/**
 * ADE Headquarters Database Core (Phase 5)
 *
 * Implements transaction-safe, WAL-enabled embedded SQLite persistence
 * via Node.js built-in node:sqlite module (DatabaseSync).
 */

import { DatabaseSync } from 'node:sqlite';

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  INITIAL_SCHEMA_SQL,
  SCHEMA_V2_SQL,
  SCHEMA_V4_SQL,
  SCHEMA_V5_SQL,
  SCHEMA_V6_SQL,
  SEED_CAPABILITIES_SQL,
  SEED_DEPARTMENTS_SQL,
} from './schema.js';

export interface DatabaseOptions {
  dbPath?: string;
  inMemory?: boolean;
  enableWal?: boolean;
  busyTimeoutMs?: number;
}

export class AppDatabase {
  private db: DatabaseSync;
  private dbPath: string;
  private isClosed = false;

  constructor(options: DatabaseOptions = {}) {
    if (options.inMemory) {
      this.dbPath = ':memory:';
      this.db = new DatabaseSync(':memory:');
    } else {
      const defaultDir = path.join(os.homedir(), '.agent-office');
      fs.mkdirSync(defaultDir, { recursive: true, mode: 0o700 });
      this.dbPath = options.dbPath || path.join(defaultDir, 'ade-headquarters.db');
      this.db = new DatabaseSync(this.dbPath);
    }

    this.configurePragmas(options.enableWal !== false, options.busyTimeoutMs || 5000);
    this.runMigrations();
  }

  /**
   * Configures SQLite PRAGMAs for performance, safety, and concurrency.
   */
  private configurePragmas(enableWal: boolean, busyTimeoutMs: number): void {
    // 1. Enforce Foreign Keys
    this.db.exec('PRAGMA foreign_keys = ON;');

    // 2. Set Busy Timeout to handle lock contention gracefully
    this.db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs};`);

    // 3. Set WAL journal mode for concurrent readers and writer (files only)
    if (this.dbPath !== ':memory:' && enableWal) {
      try {
        this.db.exec('PRAGMA journal_mode = WAL;');
        this.db.exec('PRAGMA synchronous = NORMAL;');
      } catch (err) {
        console.warn('[AppDatabase] Warning setting WAL pragma:', err);
      }
    }
  }

  /**
   * Executes versioned schema migrations.
   */
  private runMigrations(): void {
    this.transaction(() => {
      // 1. Initial Migration v1
      this.db.exec(INITIAL_SCHEMA_SQL);
      this.db.exec(SEED_DEPARTMENTS_SQL);

      const v1Existing = this.db.prepare('SELECT version FROM schema_migrations WHERE version = 1').get();
      if (!v1Existing) {
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          1,
          'initial_relational_schema_v1',
          new Date().toISOString(),
        );
      }

      // 2. Migration v2: Runtime Profiles & Multi-Account Isolation (Phase 6A)
      this.db.exec(SCHEMA_V2_SQL);

      // Safe schema alterations for tasks table
      try {
        this.db.exec('ALTER TABLE tasks ADD COLUMN required_runtime_profile_id TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE tasks ADD COLUMN bound_runtime_profile_id TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE tasks ADD COLUMN routing_decision_rationale TEXT;');
      } catch {
        /* ignore */
      }

      const v2Existing = this.db.prepare('SELECT version FROM schema_migrations WHERE version = 2').get();
      if (!v2Existing) {
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          2,
          'runtime_profiles_and_isolation_v2',
          new Date().toISOString(),
        );
      }

      // 3. Migration v3: Runtime Routing & Execution Provenance (Phase 6A.3)
      try {
        this.db.exec('ALTER TABLE executions ADD COLUMN bound_runtime_profile_id TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE executions ADD COLUMN runner_endpoint TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE executions ADD COLUMN os_user_context_id TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE executions ADD COLUMN mission_id TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE tasks ADD COLUMN os_user_context_id TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE tasks ADD COLUMN runner_endpoint TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE agent_instances ADD COLUMN runtime_profile_id TEXT;');
      } catch {
        /* ignore */
      }

      const v3Existing = this.db.prepare('SELECT version FROM schema_migrations WHERE version = 3').get();
      if (!v3Existing) {
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          3,
          'runtime_routing_and_provenance_v3',
          new Date().toISOString(),
        );
      }

      // 4. Migration v4: Agent Identity Stabilization & Unified Office Presence (Phase 6A.6)
      try {
        this.db.exec('ALTER TABLE agents ADD COLUMN seat_id TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE agents ADD COLUMN palette INTEGER DEFAULT 0;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE agents ADD COLUMN hue_shift INTEGER DEFAULT 0;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE agents ADD COLUMN avatar TEXT;');
      } catch {
        /* ignore */
      }

      // Re-link any tasks/instances pointing to ephemeral Goose <pid> to canonical Goose
      try {
        this.db.exec("UPDATE tasks SET assigned_agent_id = 'Goose' WHERE assigned_agent_id LIKE 'Goose %';");
        this.db.exec("UPDATE executions SET agent_id = 'Goose' WHERE agent_id LIKE 'Goose %';");
        this.db.exec("UPDATE agent_instances SET agent_id = 'Goose' WHERE agent_id LIKE 'Goose %';");
        this.db.exec("DELETE FROM agents WHERE agent_id LIKE 'Goose %' OR agent_id LIKE 'Atlas (%';");
      } catch {
        /* ignore */
      }

      // Ensure canonical agents exist with persistent seats
      this.db.exec(SCHEMA_V4_SQL);

      const v4Existing = this.db.prepare('SELECT version FROM schema_migrations WHERE version = 4').get();
      if (!v4Existing) {
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          4,
          'agent_identity_stabilization_v4',
          new Date().toISOString(),
        );
      }

      // 5. Migration v5: Agent Capability & Skill Registry (Phase 6B.1)
      this.db.exec(SCHEMA_V5_SQL);
      try {
        this.db.exec('ALTER TABLE tasks ADD COLUMN required_capabilities TEXT;');
      } catch {
        /* ignore */
      }
      this.db.exec(SEED_CAPABILITIES_SQL);

      const v5Existing = this.db.prepare('SELECT version FROM schema_migrations WHERE version = 5').get();
      if (!v5Existing) {
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          5,
          'capabilities_and_skills_v5',
          new Date().toISOString(),
        );
      }

      // 6. Migration v6: Capability Evidence Governance & Lifecycle (Phase 6B.1.2)
      try {
        this.db.exec("ALTER TABLE agent_capabilities ADD COLUMN lifecycle_state TEXT NOT NULL DEFAULT 'active';");
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE agent_capabilities ADD COLUMN archived_at TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec('ALTER TABLE agent_capabilities ADD COLUMN archive_reason TEXT;');
      } catch {
        /* ignore */
      }
      try {
        this.db.exec(
          'CREATE INDEX IF NOT EXISTS idx_agent_capabilities_lifecycle ON agent_capabilities(lifecycle_state);',
        );
      } catch {
        /* ignore */
      }

      // Check if skill_execution_history already has idempotency_key
      const tableInfo = this.db
        .prepare("PRAGMA table_info('skill_execution_history');")
        .all() as Array<{ name: string }>;
      const hasIdempotency = tableInfo.some((col) => col.name === 'idempotency_key');
      if (!hasIdempotency) {
        this.db.exec(SCHEMA_V6_SQL);
      }

      const v6Existing = this.db.prepare('SELECT version FROM schema_migrations WHERE version = 6').get();
      if (!v6Existing) {
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          6,
          'capability_evidence_governance_v6',
          new Date().toISOString(),
        );
      }

      // 7. Migration v7: DAG Orchestration Metadata (Phase 6B.2.1)
      const tasksTableInfo = this.db
        .prepare("PRAGMA table_info('tasks');")
        .all() as Array<{ name: string }>;
      const existingTaskCols = new Set(tasksTableInfo.map((c) => c.name));

      const v7Columns: Array<{ name: string; ddl: string }> = [
        { name: 'is_mission', ddl: 'ALTER TABLE tasks ADD COLUMN is_mission INTEGER NOT NULL DEFAULT 0;' },
        { name: 'plan_id', ddl: 'ALTER TABLE tasks ADD COLUMN plan_id TEXT;' },
        { name: 'plan_schema_version', ddl: 'ALTER TABLE tasks ADD COLUMN plan_schema_version INTEGER DEFAULT 1;' },
        { name: 'dag_stage', ddl: 'ALTER TABLE tasks ADD COLUMN dag_stage INTEGER DEFAULT 0;' },
        { name: 'topological_depth', ddl: 'ALTER TABLE tasks ADD COLUMN topological_depth INTEGER DEFAULT 0;' },
        { name: 'dag_state', ddl: "ALTER TABLE tasks ADD COLUMN dag_state TEXT DEFAULT 'planning';" },
        { name: 'dag_manifest_json', ddl: "ALTER TABLE tasks ADD COLUMN dag_manifest_json TEXT DEFAULT '{}';" },
        { name: 'mission_budget_tokens', ddl: 'ALTER TABLE tasks ADD COLUMN mission_budget_tokens INTEGER DEFAULT 100000;' },
        { name: 'mission_deadline', ddl: 'ALTER TABLE tasks ADD COLUMN mission_deadline TEXT;' },
      ];

      for (const col of v7Columns) {
        if (!existingTaskCols.has(col.name)) {
          try {
            this.db.exec(col.ddl);
          } catch {
            /* ignore */
          }
        }
      }

      try {
        this.db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_is_mission ON tasks(is_mission);');
        this.db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_dag_state ON tasks(dag_state);');
        this.db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_plan_id ON tasks(plan_id);');
      } catch {
        /* ignore */
      }

      const v7Existing = this.db.prepare('SELECT version FROM schema_migrations WHERE version = 7').get();
      if (!v7Existing) {
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          7,
          'dag_orchestration_metadata_v7',
          new Date().toISOString(),
        );
      }
    });
  }

  /**
   * Returns the underlying DatabaseSync instance for prepared statements.
   */
  public getRawDb(): DatabaseSync {
    if (this.isClosed) {
      throw new Error('Database connection is closed');
    }
    return this.db;
  }

  /**
   * Returns the path to the database file.
   */
  public getPath(): string {
    return this.dbPath;
  }

  private transactionDepth = 0;

  /**
   * Executes a callback within a managed transaction.
   * Supports nested transactions via SQLite SAVEPOINTs.
   * Commits if callback succeeds, rolls back on error.
   */
  public transaction<T>(callback: () => T): T {
    if (this.isClosed) {
      throw new Error('Database connection is closed');
    }

    const depth = this.transactionDepth++;
    const savepointName = `sp_${depth}`;

    if (depth === 0) {
      this.db.exec('BEGIN TRANSACTION;');
    } else {
      this.db.exec(`SAVEPOINT ${savepointName};`);
    }

    try {
      const result = callback();
      if (depth === 0) {
        this.db.exec('COMMIT;');
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${savepointName};`);
      }
      return result;
    } catch (err) {
      try {
        if (depth === 0) {
          this.db.exec('ROLLBACK;');
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${savepointName};`);
        }
      } catch {
        /* ignore rollback error */
      }
      throw err;
    } finally {
      this.transactionDepth--;
    }
  }

  /**
   * Runs PRAGMA integrity_check to verify database health.
   */
  public checkIntegrity(): { ok: boolean; details: string[] } {
    if (this.isClosed) {
      return { ok: false, details: ['Database connection is closed'] };
    }

    try {
      const rows = this.db.prepare('PRAGMA integrity_check;').all() as Array<{ integrity_check?: string }>;
      const results = rows.map((r) => r.integrity_check || String(Object.values(r)[0]));
      const ok = results.length === 1 && results[0] === 'ok';
      return { ok, details: results };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, details: [msg] };
    }
  }

  /**
   * Returns disk storage size and row counts for health monitoring.
   */
  public getStats(): {
    dbPath: string;
    fileSizeBytes: number;
    walSizeBytes: number;
    integrityOk: boolean;
    tableCounts: Record<string, number>;
  } {
    let fileSizeBytes = 0;
    let walSizeBytes = 0;

    if (this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)) {
      fileSizeBytes = fs.statSync(this.dbPath).size;
      const walPath = `${this.dbPath}-wal`;
      if (fs.existsSync(walPath)) {
        walSizeBytes = fs.statSync(walPath).size;
      }
    }

    const tables = [
      'departments',
      'runtime_profiles',
      'agents',
      'agent_instances',
      'tasks',
      'task_dependencies',
      'task_approvals',
      'executions',
      'execution_artifacts',
      'messages',
      'handoffs',
      'memories',
      'reviews',
      'telemetry_events',
      'audit_events',
    ];

    const tableCounts: Record<string, number> = {};
    for (const t of tables) {
      try {
        const row = this.db.prepare(`SELECT COUNT(*) as count FROM ${t}`).get() as { count: number };
        tableCounts[t] = row?.count ?? 0;
      } catch {
        tableCounts[t] = 0;
      }
    }

    const { ok: integrityOk } = this.checkIntegrity();

    return {
      dbPath: this.dbPath,
      fileSizeBytes,
      walSizeBytes,
      integrityOk,
      tableCounts,
    };
  }

  /**
   * Creates an online hot-backup of the database file.
   */
  public backup(targetDir?: string): string {
    if (this.dbPath === ':memory:') {
      throw new Error('Cannot backup in-memory database to disk');
    }

    const backupDir = targetDir || path.join(path.dirname(this.dbPath), 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `ade-headquarters.backup.${timestamp}.db`);

    // Checkpoint WAL first to flush committed transactions into main database file
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      /* ignore */
    }

    fs.copyFileSync(this.dbPath, backupPath);
    return backupPath;
  }

  /**
   * Closes the database connection cleanly.
   */
  public close(): void {
    if (!this.isClosed) {
      try {
        if (this.dbPath !== ':memory:') {
          this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        }
        this.db.close();
      } catch {
        /* ignore close errors */
      }
      this.isClosed = true;
    }
  }
}
