import * as fs from 'fs';
import * as path from 'path';
import { AppDatabase } from '../server/src/db/database.js';

console.log('Testing Schema v4 -> v5 migration on temporary database copy...');

const backupsDir = path.resolve('C:\\Users\\berto\\.agent-office\\backups');
const backupFiles = fs.readdirSync(backupsDir)
  .filter((f) => f.startsWith('phase6b1-pre-migration-') && f.endsWith('.db'))
  .sort()
  .reverse();

if (backupFiles.length === 0) {
  throw new Error('No phase6b1 backup file found to test against');
}

const latestBackup = path.join(backupsDir, backupFiles[0]);
console.log(`Using backup file: ${latestBackup}`);

const tempDbPath = path.join(backupsDir, 'temp-test-v4-to-v5.db');
if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);

fs.copyFileSync(latestBackup, tempDbPath);

// Step 1: Open DB and run migrations
const db = new AppDatabase({ dbPath: tempDbPath });
const raw = db.getRawDb();

// Step 2: Check schema version
const version = raw.prepare('SELECT MAX(version) as v FROM schema_migrations;').get() as { v: number };
console.log(`Migrated to schema version: ${version.v}`);
if (version.v !== 5) {
  throw new Error(`Expected schema version 5, got ${version.v}`);
}

// Step 3: Check preserved historical records
const tasksCount = raw.prepare('SELECT COUNT(*) as c FROM tasks;').get() as { c: number };
const executionsCount = raw.prepare('SELECT COUNT(*) as c FROM executions;').get() as { c: number };
const approvalsCount = raw.prepare('SELECT COUNT(*) as c FROM task_approvals;').get() as { c: number };
const agentsCount = raw.prepare('SELECT COUNT(*) as c FROM agents;').get() as { c: number };
const capsCount = raw.prepare('SELECT COUNT(*) as c FROM agent_capabilities;').get() as { c: number };

console.log(`Preserved counts: tasks=${tasksCount.c}, executions=${executionsCount.c}, approvals=${approvalsCount.c}, agents=${agentsCount.c}`);
console.log(`Seeded capabilities: ${capsCount.c}`);

if (tasksCount.c !== 44) throw new Error(`Expected 44 tasks, got ${tasksCount.c}`);
if (executionsCount.c !== 38) throw new Error(`Expected 38 executions, got ${executionsCount.c}`);
if (approvalsCount.c !== 10) throw new Error(`Expected 10 approvals, got ${approvalsCount.c}`);
if (agentsCount.c !== 4) throw new Error(`Expected 4 agents, got ${agentsCount.c}`);
if (capsCount.c !== 20) throw new Error(`Expected 20 capabilities, got ${capsCount.c}`);

// Step 4: Verify integrity & foreign keys
const integrity = raw.prepare('PRAGMA integrity_check;').all();
const fk = raw.prepare('PRAGMA foreign_key_check;').all();
console.log('Integrity check:', integrity);
console.log('Foreign key check:', fk);

if (integrity[0]?.integrity_check !== 'ok' || fk.length > 0) {
  throw new Error('Integrity or foreign key check failed!');
}

db.close();

// Step 5: Test Idempotency (re-opening should be safe)
const db2 = new AppDatabase({ dbPath: tempDbPath });
const raw2 = db2.getRawDb();
const version2 = raw2.prepare('SELECT MAX(version) as v FROM schema_migrations;').get() as { v: number };
const capsCount2 = raw2.prepare('SELECT COUNT(*) as c FROM agent_capabilities;').get() as { c: number };
db2.close();

console.log(`Idempotency check: version=${version2.v}, capsCount=${capsCount2.c}`);
if (version2.v !== 5 || capsCount2.c !== 20) {
  throw new Error('Idempotency check failed!');
}

// Clean up temp file
fs.unlinkSync(tempDbPath);
console.log('Schema v4 -> v5 migration and idempotency test PASSED!');
