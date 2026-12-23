const { DatabaseSync } = require('node:sqlite');
const dbPath = 'C:/Users/berto/.agent-office/ade-headquarters.db';
const db = new DatabaseSync(dbPath);
const integrity = db.prepare('PRAGMA integrity_check').all();
const fk = db.prepare('PRAGMA foreign_key_check').all();
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
console.log('Tables:', tables.map(t => t.name));
console.log('Integrity:', integrity);
console.log('FK check:', fk);

const version = db.prepare('SELECT max(version) as version FROM schema_migrations').get();
console.log('Schema version in schema_migrations:', version);

for (const t of tables.map(x => x.name)) {
  const count = db.prepare(`SELECT count(*) as count FROM ${t}`).get();
  console.log(`Table ${t}: ${count.count} rows`);
}
db.close();
