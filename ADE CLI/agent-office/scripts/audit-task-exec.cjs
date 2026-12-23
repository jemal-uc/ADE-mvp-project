const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const os = require('node:os');

const liveDb = new DatabaseSync(path.join(os.homedir(), '.agent-office', 'ade-headquarters.db'));

console.log('=== PRAGMA integrity_check ===');
const integrity = liveDb.prepare('PRAGMA integrity_check').all();
console.log(integrity);

console.log('=== PRAGMA foreign_key_check ===');
const fkCheck = liveDb.prepare('PRAGMA foreign_key_check').all();
console.log(fkCheck);

console.log('=== SCHEMA VERSION & MIGRATIONS ===');
const migrations = liveDb.prepare('SELECT * FROM schema_migrations ORDER BY version ASC').all();
console.log(migrations);
