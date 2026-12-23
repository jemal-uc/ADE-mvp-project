const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const os = require('node:os');

const backupDb = new DatabaseSync(path.join(os.homedir(), '.agent-office', 'backups', 'phase6a6-pre-stabilization-2026-11-24T12-32-23-809Z.db'));

console.log('=== FIND EXACT TASK WITH Atlas (28940) ===');
const t = backupDb.prepare("SELECT task_id, title, assigned_agent_id, assigned_instance_id, worker_pid, resident_pid, created_at, status FROM tasks WHERE assigned_agent_id LIKE '%28940%' OR assigned_agent_id LIKE 'Atlas (%'").all();
console.log(t);

console.log('\n=== SEARCHING BACKUP DB FOR HERMES & PRIME ===');
const tables = backupDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
let foundHermes = false;
let foundPrime = false;

for (const { name } of tables) {
  const rows = backupDb.prepare('SELECT * FROM ' + name).all();
  const s = JSON.stringify(rows);
  if (s.toLowerCase().includes('hermes')) {
    console.log('Found hermes in table:', name);
    foundHermes = true;
  }
  if (s.toLowerCase().includes('prime')) {
    console.log('Found prime in table:', name);
    foundPrime = true;
  }
}
if (!foundHermes) console.log('Hermes was NOT found anywhere in backup database.');
if (!foundPrime) console.log('Prime was NOT found anywhere in backup database.');
