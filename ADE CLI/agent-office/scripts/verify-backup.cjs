const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const backupPath = path.resolve('C:\\Users\\berto\\.agent-office\\backups\\phase6a3-pre-v3-20261124-165236.db');

try {
  const db = new DatabaseSync(backupPath, { readOnly: true });

  // 1. PRAGMA integrity_check
  const integrityRows = db.prepare('PRAGMA integrity_check;').all();
  const integrityOk = integrityRows.length === 1 && integrityRows[0].integrity_check === 'ok';

  // 2. PRAGMA foreign_key_check
  const fkRows = db.prepare('PRAGMA foreign_key_check;').all();
  const fkOk = fkRows.length === 0;

  // 3. Tables in sqlite_master
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;").all().map(r => r.name);

  // 4. Schema migrations
  let migrations = [];
  try {
    migrations = db.prepare('SELECT * FROM schema_migrations ORDER BY version ASC;').all();
  } catch (err) {
    migrations = [{ error: err.message }];
  }

  // 5. Table record counts
  const counts = {};
  for (const table of tables) {
    try {
      const countRow = db.prepare(`SELECT count(*) as count FROM "${table}";`).get();
      counts[table] = countRow.count;
    } catch (err) {
      counts[table] = `Error: ${err.message}`;
    }
  }

  // 6. Check columns of tasks and executions
  const taskCols = db.prepare('PRAGMA table_info(tasks);').all().map(c => c.name);
  const execCols = db.prepare('PRAGMA table_info(executions);').all().map(c => c.name);

  db.close();

  const report = {
    backupPath,
    integrityCheck: {
      passed: integrityOk,
      raw: integrityRows,
    },
    foreignKeyCheck: {
      passed: fkOk,
      violations: fkRows,
    },
    tables,
    migrations,
    latestSchemaVersion: migrations.length > 0 ? migrations[migrations.length - 1].version : null,
    recordCounts: counts,
    columns: {
      tasks: taskCols,
      executions: execCols,
    },
  };

  console.log(JSON.stringify(report, null, 2));
} catch (err) {
  console.error(JSON.stringify({ error: err.message, stack: err.stack }));
  process.exit(1);
}
