/**
 * SQLite Persistence Module using node:sqlite
 * Stores persistent task metadata, state transitions, real-time events, and agent roles.
 */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

let instance = null;

function getDb(dbPath = null) {
  if (instance) return instance;

  const targetPath = dbPath || path.resolve(__dirname, '..', 'data', 'orchestrator.db');
  const targetDir = path.dirname(targetPath);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const db = new DatabaseSync(targetPath);

  // Initialize Schema
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      workspace TEXT NOT NULL,
      test_cmd TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      duration_ms INTEGER,
      roles_json TEXT,
      plan_json TEXT,
      git_diff TEXT,
      test_results_json TEXT,
      review_json TEXT,
      error_json TEXT,
      log_path TEXT
    );

    CREATE TABLE IF NOT EXISTS task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      message TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      data_json TEXT,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_roles (
      role TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at);
    CREATE INDEX IF NOT EXISTS idx_events_task_id ON task_events(task_id);
  `);

  // Default agent roles if not yet seeded
  const existingRoles = db.prepare('SELECT COUNT(*) as count FROM agent_roles').get();
  if (existingRoles.count === 0) {
    const insertRole = db.prepare('INSERT INTO agent_roles (role, agent_id) VALUES (?, ?)');
    insertRole.run('orchestrator', 'codex');
    insertRole.run('analyst', 'codex');
    insertRole.run('implementer', 'antigravity');
    insertRole.run('reviewer', 'codex');
  }

  instance = db;
  return db;
}

/**
 * Recovers interrupted tasks on server startup.
 * Tasks in non-terminal states are transitioned to INTERRUPTED.
 */
function recoverInterruptedTasks(db = null) {
  const activeDb = db || getDb();
  const nonTerminal = ['QUEUED', 'PLANNING', 'IMPLEMENTING', 'TESTING', 'REVIEWING'];
  const placeholders = nonTerminal.map(() => '?').join(',');
  const query = `SELECT id, status FROM tasks WHERE status IN (${placeholders})`;
  const rows = activeDb.prepare(query).all(...nonTerminal);

  const now = new Date().toISOString();
  const updateStmt = activeDb.prepare(`
    UPDATE tasks 
    SET status = 'INTERRUPTED', 
        updated_at = ?, 
        completed_at = ?,
        error_json = ? 
    WHERE id = ?
  `);

  const eventStmt = activeDb.prepare(`
    INSERT INTO task_events (task_id, stage, message, timestamp, data_json)
    VALUES (?, 'INTERRUPTED', 'Application was restarted while task was in progress.', ?, ?)
  `);

  for (const row of rows) {
    const errorData = JSON.stringify({
      code: 'TASK_INTERRUPTED_BY_RESTART',
      message: `Task ${row.id} was in state ${row.status} when the application restarted.`
    });
    updateStmt.run(now, now, errorData, row.id);
    eventStmt.run(row.id, now, errorData);
  }

  return rows.length;
}

/**
 * Upserts a task record.
 */
function upsertTask(task, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();

  const existing = activeDb.prepare('SELECT id FROM tasks WHERE id = ?').get(task.id);
  if (!existing) {
    const insert = activeDb.prepare(`
      INSERT INTO tasks (
        id, prompt, workspace, test_cmd, status, created_at, updated_at,
        completed_at, duration_ms, roles_json, plan_json, git_diff,
        test_results_json, review_json, error_json, log_path
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `);
    insert.run(
      task.id,
      task.prompt,
      task.workspace,
      task.testCmd || null,
      task.status || 'QUEUED',
      task.createdAt || now,
      task.updatedAt || now,
      task.completedAt || null,
      task.durationMs || null,
      task.roles ? JSON.stringify(task.roles) : null,
      task.plan ? JSON.stringify(task.plan) : null,
      task.gitDiff || null,
      task.testResults ? JSON.stringify(task.testResults) : null,
      task.review ? JSON.stringify(task.review) : null,
      task.error ? JSON.stringify(task.error) : null,
      task.logPath || null
    );
  } else {
    const update = activeDb.prepare(`
      UPDATE tasks SET
        status = COALESCE(?, status),
        updated_at = ?,
        completed_at = COALESCE(?, completed_at),
        duration_ms = COALESCE(?, duration_ms),
        roles_json = COALESCE(?, roles_json),
        plan_json = COALESCE(?, plan_json),
        git_diff = COALESCE(?, git_diff),
        test_results_json = COALESCE(?, test_results_json),
        review_json = COALESCE(?, review_json),
        error_json = COALESCE(?, error_json),
        log_path = COALESCE(?, log_path)
      WHERE id = ?
    `);
    update.run(
      task.status || null,
      now,
      task.completedAt || null,
      task.durationMs || null,
      task.roles ? JSON.stringify(task.roles) : null,
      task.plan ? JSON.stringify(task.plan) : null,
      task.gitDiff || null,
      task.testResults ? JSON.stringify(task.testResults) : null,
      task.review ? JSON.stringify(task.review) : null,
      task.error ? JSON.stringify(task.error) : null,
      task.logPath || null,
      task.id
    );
  }

  return getTask(task.id, activeDb);
}

/**
 * Retrieves a single task by ID.
 */
function getTask(id, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!row) return null;

  return {
    id: row.id,
    prompt: row.prompt,
    workspace: row.workspace,
    testCmd: row.test_cmd,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    roles: row.roles_json ? JSON.parse(row.roles_json) : null,
    plan: row.plan_json ? JSON.parse(row.plan_json) : null,
    gitDiff: row.git_diff,
    testResults: row.test_results_json ? JSON.parse(row.test_results_json) : null,
    review: row.review_json ? JSON.parse(row.review_json) : null,
    error: row.error_json ? JSON.parse(row.error_json) : null,
    logPath: row.log_path
  };
}

/**
 * Lists tasks with optional filters.
 */
function listTasks(filters = {}, db = null) {
  const activeDb = db || getDb();
  let query = 'SELECT * FROM tasks WHERE 1=1';
  const params = [];

  if (filters.status) {
    query += ' AND status = ?';
    params.push(filters.status);
  }
  if (filters.workspace) {
    query += ' AND workspace LIKE ?';
    params.push(`%${filters.workspace}%`);
  }
  if (filters.search) {
    query += ' AND (id LIKE ? OR prompt LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }

  query += ' ORDER BY created_at DESC';

  if (filters.limit) {
    query += ' LIMIT ?';
    params.push(parseInt(filters.limit, 10));
  }

  const rows = activeDb.prepare(query).all(...params);
  return rows.map((row) => ({
    id: row.id,
    prompt: row.prompt,
    workspace: row.workspace,
    testCmd: row.test_cmd,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    roles: row.roles_json ? JSON.parse(row.roles_json) : null,
    plan: row.plan_json ? JSON.parse(row.plan_json) : null,
    gitDiff: row.git_diff,
    testResults: row.test_results_json ? JSON.parse(row.test_results_json) : null,
    review: row.review_json ? JSON.parse(row.review_json) : null,
    error: row.error_json ? JSON.parse(row.error_json) : null,
    logPath: row.log_path
  }));
}

/**
 * Records a real-time event for a task.
 */
function addTaskEvent(taskId, stage, message, data = null, db = null) {
  const activeDb = db || getDb();
  const now = new Date().toISOString();
  const insert = activeDb.prepare(`
    INSERT INTO task_events (task_id, stage, message, timestamp, data_json)
    VALUES (?, ?, ?, ?, ?)
  `);
  insert.run(taskId, stage, message, now, data ? JSON.stringify(data) : null);
}

/**
 * Retrieves events for a specific task.
 */
function getTaskEvents(taskId, db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare(`
    SELECT * FROM task_events WHERE task_id = ? ORDER BY id ASC
  `).all(taskId);

  return rows.map((r) => ({
    id: r.id,
    taskId: r.task_id,
    stage: r.stage,
    message: r.message,
    timestamp: r.timestamp,
    data: r.data_json ? JSON.parse(r.data_json) : null
  }));
}

/**
 * Agent role configuration getters and setters.
 */
function getAgentRoles(db = null) {
  const activeDb = db || getDb();
  const rows = activeDb.prepare('SELECT role, agent_id FROM agent_roles').all();
  const roles = {};
  for (const r of rows) {
    roles[r.role] = r.agent_id;
  }
  return roles;
}

function setAgentRole(role, agentId, db = null) {
  const activeDb = db || getDb();
  const stmt = activeDb.prepare(`
    INSERT INTO agent_roles (role, agent_id) VALUES (?, ?)
    ON CONFLICT(role) DO UPDATE SET agent_id = excluded.agent_id
  `);
  stmt.run(role, agentId);
}

/**
 * Generic application settings getters and setters.
 */
function getSetting(key, defaultValue = null, db = null) {
  const activeDb = db || getDb();
  const row = activeDb.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return defaultValue;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

function setSetting(key, value, db = null) {
  const activeDb = db || getDb();
  const strValue = typeof value === 'string' ? value : JSON.stringify(value);
  const stmt = activeDb.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  stmt.run(key, strValue);
}

module.exports = {
  getDb,
  recoverInterruptedTasks,
  upsertTask,
  getTask,
  listTasks,
  addTaskEvent,
  getTaskEvents,
  getAgentRoles,
  setAgentRole,
  getSetting,
  setSetting
};
