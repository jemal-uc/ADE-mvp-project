import { DatabaseSync } from 'node:sqlite';
import { AppDatabase } from '../server/src/db/database.js';

const dbPath = 'C:/Users/berto/.agent-office/ade-headquarters.db';

console.log('--- Applying Schema v7 to Production Database ---');
// Opening with AppDatabase automatically triggers runMigrations()
const appDb = new AppDatabase({ dbPath });
const raw = appDb.getRawDb();

// 1. Check migrations table
const migrations = raw.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC').all() as any[];
console.log('Applied migrations:', migrations.map(m => `${m.version}: ${m.name}`));

// 2. Check tasks table columns
const taskCols = raw.prepare("PRAGMA table_info('tasks')").all() as any[];
const colNames = taskCols.map(c => c.name);
const v7Expected = [
  'is_mission',
  'plan_id',
  'plan_schema_version',
  'dag_stage',
  'topological_depth',
  'dag_state',
  'dag_manifest_json',
  'mission_budget_tokens',
  'mission_deadline'
];
const missing = v7Expected.filter(c => !colNames.includes(c));
console.log('V7 columns check:', missing.length === 0 ? 'ALL 9 V7 COLUMNS PRESENT' : `MISSING: ${missing.join(', ')}`);

// 3. Check integrity and foreign keys
const integrity = raw.prepare('PRAGMA integrity_check').all() as any[];
const fk = raw.prepare('PRAGMA foreign_key_check').all() as any[];
console.log('Integrity check:', integrity[0]?.integrity_check);
console.log('Foreign key check (violations count):', fk.length);

// 4. Verify historical data counts
const agentCount = (raw.prepare('SELECT count(*) as c FROM agents').get() as any).c;
const taskCount = (raw.prepare('SELECT count(*) as c FROM tasks').get() as any).c;
const execCount = (raw.prepare('SELECT count(*) as c FROM executions').get() as any).c;
const approvalCount = (raw.prepare('SELECT count(*) as c FROM task_approvals').get() as any).c;
const capCount = (raw.prepare('SELECT count(*) as c FROM agent_capabilities').get() as any).c;

console.log('Entity counts:', {
  agents: agentCount,
  tasks: taskCount,
  executions: execCount,
  approvals: approvalCount,
  capabilities: capCount
});

appDb.close();
console.log('--- Migration & Verification Complete ---');
