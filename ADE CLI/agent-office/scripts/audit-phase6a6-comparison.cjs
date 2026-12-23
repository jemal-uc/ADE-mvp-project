const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const os = require('node:os');

const backupPath = path.join(os.homedir(), '.agent-office', 'backups', 'phase6a6-pre-stabilization-2026-11-24T12-32-23-809Z.db');
const livePath = path.join(os.homedir(), '.agent-office', 'ade-headquarters.db');

const backupDb = new DatabaseSync(backupPath);
const liveDb = new DatabaseSync(livePath);

console.log('=== TABLES IN BACKUP ===');
const bTables = backupDb.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
console.log(bTables.map(t => t.name));

console.log('\n=== TABLES IN LIVE ===');
const lTables = liveDb.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
console.log(lTables.map(t => t.name));

console.log('\n=== ROW COUNTS ACROSS ALL TABLES ===');
for (const { name } of bTables) {
  if (name.startsWith('sqlite_')) continue;
  const bCount = backupDb.prepare(`SELECT count(*) as c FROM ${name}`).get().c;
  let lCount = 'MISSING';
  try {
    lCount = liveDb.prepare(`SELECT count(*) as c FROM ${name}`).get().c;
  } catch (e) {}
  console.log(`${name.padEnd(25)}: Backup = ${bCount}, Live = ${lCount}`);
}
