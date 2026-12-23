const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const dbPath = path.resolve('C:\\Users\\berto\\.agent-office\\ade-headquarters.db');
const backupsDir = path.resolve('C:\\Users\\berto\\.agent-office\\backups');

fs.mkdirSync(backupsDir, { recursive: true });

function formatTimestamp(d) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = d.getFullYear();
  const MM = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  const HH = pad(d.getHours());
  const mm = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  return `${yyyy}${MM}${dd}-${HH}${mm}${ss}`;
}

const timestamp = formatTimestamp(new Date());
const backupFilename = `phase6a3-safe-pre-migration-${timestamp}.db`;
const backupPath = path.join(backupsDir, backupFilename);

if (fs.existsSync(backupPath)) {
  console.error(`Backup file already exists: ${backupPath}`);
  process.exit(1);
}

console.log(`Starting safe backup creation:`);
console.log(`Source: ${dbPath}`);
console.log(`Target: ${backupPath}`);

// 1. Open live DB to inspect journal mode and perform wal_checkpoint(TRUNCATE)
const liveDb = new DatabaseSync(dbPath);

const journalMode = liveDb.prepare('PRAGMA journal_mode;').get();
console.log(`Current journal_mode: ${JSON.stringify(journalMode)}`);

const checkpointResult = liveDb.prepare('PRAGMA wal_checkpoint(TRUNCATE);').get();
console.log(`WAL checkpoint (TRUNCATE) result: ${JSON.stringify(checkpointResult)}`);

const preIntegrity = liveDb.prepare('PRAGMA integrity_check;').all();
const preFk = liveDb.prepare('PRAGMA foreign_key_check;').all();

console.log(`Source integrity_check: ${JSON.stringify(preIntegrity)}`);
console.log(`Source foreign_key_check: ${JSON.stringify(preFk)}`);

liveDb.close();
console.log('Live database connection closed cleanly.');

// 2. Perform safe filesystem copy
fs.copyFileSync(dbPath, backupPath);
const stat = fs.statSync(backupPath);
console.log(`Copied ${stat.size} bytes to ${backupPath}`);

// 3. Open backup file read-only to verify integrity and content
const backupDb = new DatabaseSync(backupPath, { readOnly: true });

const backupIntegrity = backupDb.prepare('PRAGMA integrity_check;').all();
const backupFk = backupDb.prepare('PRAGMA foreign_key_check;').all();
const migrations = backupDb.prepare('SELECT * FROM schema_migrations ORDER BY version ASC;').all();
const tables = backupDb.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;").all().map(r => r.name);

const counts = {};
for (const t of tables) {
  try {
    const c = backupDb.prepare(`SELECT count(*) as count FROM "${t}";`).get();
    counts[t] = c.count;
  } catch (err) {
    counts[t] = err.message;
  }
}

backupDb.close();
console.log('Backup database verification connection closed.');

const result = {
  success: true,
  backupPath,
  fileSize: stat.size,
  journalMode: journalMode.journal_mode,
  checkpointResult,
  integrityCheck: backupIntegrity,
  foreignKeyCheck: backupFk,
  migrations,
  latestVersion: migrations[migrations.length - 1].version,
  recordCounts: counts,
};

console.log('--- BACKUP_VERIFICATION_REPORT ---');
console.log(JSON.stringify(result, null, 2));
