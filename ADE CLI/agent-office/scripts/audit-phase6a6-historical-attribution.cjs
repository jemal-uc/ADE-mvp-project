const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const os = require('node:os');

const backupPath = path.join(os.homedir(), '.agent-office', 'backups', 'phase6a6-pre-stabilization-2026-11-24T12-32-23-809Z.db');
const livePath = path.join(os.homedir(), '.agent-office', 'ade-headquarters.db');

const backupDb = new DatabaseSync(backupPath);
const liveDb = new DatabaseSync(livePath);

console.log('=== INVESTIGATING TASKS TABLE CHANGES ===');
const backupTasks = backupDb.prepare('SELECT * FROM tasks ORDER BY task_id').all();
const liveTasks = liveDb.prepare('SELECT * FROM tasks ORDER BY task_id').all();

const changedTasks = [];
for (const bTask of backupTasks) {
  const lTask = liveTasks.find(t => t.task_id === bTask.task_id);
  if (!lTask) {
    console.log(`[DELETED TASK] ${bTask.task_id}`);
    continue;
  }
  // Check if assigned_agent_id changed
  if (bTask.assigned_agent_id !== lTask.assigned_agent_id) {
    changedTasks.push({
      task_id: bTask.task_id,
      title: bTask.title,
      department: bTask.department,
      backup_assigned: bTask.assigned_agent_id,
      live_assigned: lTask.assigned_agent_id,
      required_runtime: bTask.required_runtime_profile_id,
      created_at: bTask.created_at,
    });
  }
}
console.log(`Total tasks changed: ${changedTasks.length}`);
console.log(JSON.stringify(changedTasks, null, 2));

console.log('\n=== INVESTIGATING EXECUTIONS TABLE CHANGES ===');
const backupExecs = backupDb.prepare('SELECT * FROM executions ORDER BY execution_id').all();
const liveExecs = liveDb.prepare('SELECT * FROM executions ORDER BY execution_id').all();

const changedExecs = [];
for (const bExec of backupExecs) {
  const lExec = liveExecs.find(e => e.execution_id === bExec.execution_id);
  if (!lExec) {
    console.log(`[DELETED EXECUTION] ${bExec.execution_id}`);
    continue;
  }
  if (bExec.agent_id !== lExec.agent_id) {
    changedExecs.push({
      execution_id: bExec.execution_id,
      task_id: bExec.task_id,
      backup_agent_id: bExec.agent_id,
      live_agent_id: lExec.agent_id,
      runtime_profile_id: bExec.runtime_profile_id,
      status: bExec.status,
      started_at: bExec.started_at,
      metadata: bExec.metadata_json,
    });
  }
}
console.log(`Total executions changed: ${changedExecs.length}`);
console.log(JSON.stringify(changedExecs, null, 2));

console.log('\n=== TASKS STILL REFERENCING TRANSIENT OR NON-CANONICAL AGENT IDS IN LIVE ===');
const nonCanonicalTasks = liveDb.prepare(`
  SELECT task_id, title, assigned_agent_id, department, created_at 
  FROM tasks 
  WHERE assigned_agent_id NOT IN ('Atlas Supreme', 'Athena', 'Apollo', 'Goose') AND assigned_agent_id IS NOT NULL
`).all();
console.log(nonCanonicalTasks);

console.log('\n=== EXECUTIONS STILL REFERENCING TRANSIENT OR NON-CANONICAL AGENT IDS IN LIVE ===');
const nonCanonicalExecs = liveDb.prepare(`
  SELECT execution_id, task_id, agent_id, runtime_profile_id, started_at 
  FROM executions 
  WHERE agent_id NOT IN ('Atlas Supreme', 'Athena', 'Apollo', 'Goose')
`).all();
console.log(nonCanonicalExecs);

console.log('\n=== AGENT INSTANCES IN LIVE DB ===');
const instances = liveDb.prepare('SELECT * FROM agent_instances').all();
console.log(instances);
