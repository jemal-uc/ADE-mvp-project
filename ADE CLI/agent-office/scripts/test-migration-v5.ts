import { AppDatabase } from '../server/src/db/database.js';

console.log('Testing Schema v5 migration on in-memory database...');

const db = new AppDatabase({ inMemory: true });
const raw = db.getRawDb();

// 1. Verify schema version
const version = raw.prepare('SELECT MAX(version) as v FROM schema_migrations;').get() as { v: number };
console.log('Current schema version:', version.v);
if (version.v !== 5) {
  throw new Error(`Expected schema version 5, got ${version.v}`);
}

// 2. Verify agent_capabilities table
const capCount = raw.prepare('SELECT COUNT(*) as c FROM agent_capabilities;').get() as { c: number };
console.log('Total seeded capabilities:', capCount.c);
if (capCount.c !== 20) {
  throw new Error(`Expected 20 seeded capabilities, got ${capCount.c}`);
}

// 3. Verify per-agent capabilities
const agents = ['Atlas Supreme', 'Athena', 'Apollo', 'Goose'];
for (const a of agents) {
  const count = raw.prepare('SELECT COUNT(*) as c FROM agent_capabilities WHERE agent_id = ?;').get(a) as { c: number };
  console.log(`Agent ${a} capability count:`, count.c);
  if (count.c !== 5) {
    throw new Error(`Agent ${a} should have 5 capabilities, got ${count.c}`);
  }
}

// 4. Verify skill_execution_history table exists
const historyCount = raw.prepare('SELECT COUNT(*) as c FROM skill_execution_history;').get() as { c: number };
console.log('History count (initial):', historyCount.c);

// 5. Verify tasks table has required_capabilities column
const taskCols = raw.prepare("PRAGMA table_info('tasks');").all() as Array<{ name: string }>;
const hasReqCap = taskCols.some((col) => col.name === 'required_capabilities');
console.log('Tasks table has required_capabilities column:', hasReqCap);
if (!hasReqCap) {
  throw new Error('Tasks table missing required_capabilities column');
}

// 6. Verify integrity check and foreign key check
const integrity = raw.prepare('PRAGMA integrity_check;').all();
const fk = raw.prepare('PRAGMA foreign_key_check;').all();
console.log('Integrity check:', integrity);
console.log('Foreign key check:', fk);

if (integrity[0]?.integrity_check !== 'ok' || fk.length > 0) {
  throw new Error('Integrity or foreign key check failed!');
}

console.log('Schema v5 in-memory test PASSED successfully!');
