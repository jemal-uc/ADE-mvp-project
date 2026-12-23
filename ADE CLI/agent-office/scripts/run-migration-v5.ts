import * as path from 'path';
import { AppDatabase } from '../server/src/db/database.js';

console.log('Applying Schema v5 migration to live database...');

const dbPath = path.resolve('C:\\Users\\berto\\.agent-office\\ade-headquarters.db');
const db = new AppDatabase({ dbPath });
const raw = db.getRawDb();

const version = raw.prepare('SELECT MAX(version) as v FROM schema_migrations;').get() as { v: number };
const tasksCount = raw.prepare('SELECT COUNT(*) as c FROM tasks;').get() as { c: number };
const executionsCount = raw.prepare('SELECT COUNT(*) as c FROM executions;').get() as { c: number };
const capsCount = raw.prepare('SELECT COUNT(*) as c FROM agent_capabilities;').get() as { c: number };

const integrity = raw.prepare('PRAGMA integrity_check;').all();
const fk = raw.prepare('PRAGMA foreign_key_check;').all();

console.log(`Live DB successfully migrated to Schema v${version.v}!`);
console.log(`Record counts: tasks=${tasksCount.c}, executions=${executionsCount.c}, capabilities=${capsCount.c}`);
console.log(`Integrity check:`, integrity);
console.log(`Foreign key check:`, fk);

raw.prepare('PRAGMA wal_checkpoint(TRUNCATE);').get();
db.close();

console.log('Migration v5 complete and live database closed cleanly.');
