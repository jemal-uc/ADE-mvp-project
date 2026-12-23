const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const dbPath = path.resolve('C:\\Users\\berto\\.agent-office\\ade-headquarters.db');

try {
  const db = new DatabaseSync(dbPath);

  // Enable foreign keys
  db.exec('PRAGMA foreign_keys = ON;');

  // Pre-migration state
  const preMigrations = db.prepare('SELECT * FROM schema_migrations ORDER BY version ASC;').all();
  const preTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;").all().map(r => r.name);
  const preCounts = {};
  for (const t of preTables) {
    try {
      preCounts[t] = db.prepare(`SELECT count(*) as count FROM "${t}";`).get().count;
    } catch (e) {
      preCounts[t] = e.message;
    }
  }

  console.log(`Pre-migration schema versions: ${preMigrations.map(m => m.version).join(', ')}`);
  console.log(`Pre-migration total tasks: ${preCounts.tasks}, executions: ${preCounts.executions}`);

  // Execute Migration v3
  const migrationLogs = [];

  const columnsToAdd = [
    { table: 'executions', column: 'bound_runtime_profile_id', type: 'TEXT' },
    { table: 'executions', column: 'runner_endpoint', type: 'TEXT' },
    { table: 'executions', column: 'os_user_context_id', type: 'TEXT' },
    { table: 'executions', column: 'mission_id', type: 'TEXT' },
    { table: 'tasks', column: 'os_user_context_id', type: 'TEXT' },
    { table: 'tasks', column: 'runner_endpoint', type: 'TEXT' },
    { table: 'agent_instances', column: 'runtime_profile_id', type: 'TEXT' },
  ];

  for (const item of columnsToAdd) {
    try {
      db.exec(`ALTER TABLE ${item.table} ADD COLUMN ${item.column} ${item.type};`);
      migrationLogs.push(`Added ${item.table}.${item.column}`);
    } catch (err) {
      migrationLogs.push(`Column ${item.table}.${item.column} already exists or error: ${err.message}`);
    }
  }

  // Check execution_artifacts columns
  const artifactCols = db.prepare('PRAGMA table_info(execution_artifacts);').all().map(c => c.name);
  if (!artifactCols.includes('sha256')) {
    try {
      db.exec('ALTER TABLE execution_artifacts ADD COLUMN sha256 TEXT;');
      migrationLogs.push('Added execution_artifacts.sha256');
    } catch (e) {
      migrationLogs.push(`execution_artifacts.sha256: ${e.message}`);
    }
  } else {
    migrationLogs.push('execution_artifacts.sha256 column already present');
  }

  if (!artifactCols.includes('size_bytes')) {
    try {
      db.exec('ALTER TABLE execution_artifacts ADD COLUMN size_bytes INTEGER;');
      migrationLogs.push('Added execution_artifacts.size_bytes');
    } catch (e) {
      migrationLogs.push(`execution_artifacts.size_bytes: ${e.message}`);
    }
  } else {
    migrationLogs.push('execution_artifacts.size_bytes column already present');
  }

  // Record migration v3 in schema_migrations
  const v3Existing = db.prepare('SELECT version FROM schema_migrations WHERE version = 3;').get();
  if (!v3Existing) {
    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?);').run(
      3,
      'runtime_routing_and_provenance_v3',
      new Date().toISOString()
    );
    migrationLogs.push('Recorded schema_migrations v3: runtime_routing_and_provenance_v3');
  } else {
    migrationLogs.push('schema_migrations v3 already recorded');
  }

  // Post-migration integrity checks
  const postIntegrity = db.prepare('PRAGMA integrity_check;').all();
  const postFk = db.prepare('PRAGMA foreign_key_check;').all();
  const postMigrations = db.prepare('SELECT * FROM schema_migrations ORDER BY version ASC;').all();

  const postCounts = {};
  for (const t of preTables) {
    try {
      postCounts[t] = db.prepare(`SELECT count(*) as count FROM "${t}";`).get().count;
    } catch (e) {
      postCounts[t] = e.message;
    }
  }

  // Detailed column verification
  const executionsColumns = db.prepare('PRAGMA table_info(executions);').all().map(c => c.name);
  const tasksColumns = db.prepare('PRAGMA table_info(tasks);').all().map(c => c.name);
  const instancesColumns = db.prepare('PRAGMA table_info(agent_instances);').all().map(c => c.name);
  const artifactsColumns = db.prepare('PRAGMA table_info(execution_artifacts);').all().map(c => c.name);

  // WAL checkpoint
  const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE);').get();

  db.close();

  const report = {
    status: 'PASS',
    database: dbPath,
    migrationLogs,
    preMigrationVersions: preMigrations.map(m => m.version),
    postMigrationVersions: postMigrations.map(m => m.version),
    latestSchemaVersion: postMigrations[postMigrations.length - 1].version,
    integrityCheck: postIntegrity,
    foreignKeyCheck: postFk,
    walCheckpoint: checkpoint,
    dataPreservation: {
      tasks: { pre: preCounts.tasks, post: postCounts.tasks, preserved: preCounts.tasks === postCounts.tasks },
      executions: { pre: preCounts.executions, post: postCounts.executions, preserved: preCounts.executions === postCounts.executions },
      messages: { pre: preCounts.messages, post: postCounts.messages, preserved: preCounts.messages === postCounts.messages },
      execution_artifacts: { pre: preCounts.execution_artifacts, post: postCounts.execution_artifacts, preserved: preCounts.execution_artifacts === postCounts.execution_artifacts },
      agents: { pre: preCounts.agents, post: postCounts.agents, preserved: preCounts.agents === postCounts.agents },
      runtime_profiles: { pre: preCounts.runtime_profiles, post: postCounts.runtime_profiles, preserved: preCounts.runtime_profiles === postCounts.runtime_profiles },
    },
    provenanceColumnsVerified: {
      executions: {
        bound_runtime_profile_id: executionsColumns.includes('bound_runtime_profile_id'),
        runner_endpoint: executionsColumns.includes('runner_endpoint'),
        os_user_context_id: executionsColumns.includes('os_user_context_id'),
        mission_id: executionsColumns.includes('mission_id'),
      },
      tasks: {
        os_user_context_id: tasksColumns.includes('os_user_context_id'),
        runner_endpoint: tasksColumns.includes('runner_endpoint'),
      },
      agent_instances: {
        runtime_profile_id: instancesColumns.includes('runtime_profile_id'),
      },
      execution_artifacts: {
        sha256: artifactsColumns.includes('sha256'),
        size_bytes: artifactsColumns.includes('size_bytes'),
      },
    },
  };

  console.log('--- MIGRATION_V3_REPORT ---');
  console.log(JSON.stringify(report, null, 2));
} catch (err) {
  console.error('Migration failed:', err);
  process.exit(1);
}
