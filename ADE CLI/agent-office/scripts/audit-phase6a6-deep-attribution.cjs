const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const backupPath = path.join(os.homedir(), '.agent-office', 'backups', 'phase6a6-pre-stabilization-2026-11-24T12-32-23-809Z.db');
const livePath = path.join(os.homedir(), '.agent-office', 'ade-headquarters.db');

const backupDb = new DatabaseSync(backupPath);
const liveDb = new DatabaseSync(livePath);

console.log('=== INSPECTING THE TASK WITH Atlas (28940) ===');
const atlasTask = liveDb.prepare("SELECT * FROM tasks WHERE assigned_agent_id LIKE '%28940%' OR assigned_agent_id LIKE 'Atlas%'").all();
console.log(JSON.stringify(atlasTask, null, 2));

console.log('=== INSPECTING EXECUTIONS FOR ATLAS TASKS ===');
const atlasExecs = liveDb.prepare("SELECT * FROM executions WHERE agent_id LIKE '%28940%' OR agent_id LIKE 'Atlas%'").all();
console.log(JSON.stringify(atlasExecs, null, 2));

console.log('\n=== DETAILED BREAKDOWN OF ALL 7 TASKS WHOSE AGENT ID CHANGED ===');
const targetTaskIds = [
  'task-mwu3k73j-xxc9',
  'task-mwu6mv1o-rbrm',
  'task-mwubatnb-xal5',
  'task-mwubau8b-8cwa',
  'task-mwubbkto-wgua',
  'task-mwubbkuh-thjz',
  'task-mwubblmg-wj0w'
];

for (const id of targetTaskIds) {
  const bTask = backupDb.prepare('SELECT * FROM tasks WHERE task_id = ?').get(id);
  const lTask = liveDb.prepare('SELECT * FROM tasks WHERE task_id = ?').get(id);
  const execs = liveDb.prepare('SELECT * FROM executions WHERE task_id = ?').all();
  console.log('--------------------------------------------------');
  console.log(`Task ID: ${id}`);
  console.log(`Title: ${bTask.title}`);
  console.log(`Description: ${bTask.description}`);
  console.log(`Original Assigned Agent: ${bTask.assigned_agent_id}`);
  console.log(`New Assigned Agent: ${lTask.assigned_agent_id}`);
  console.log(`Required Runtime: ${bTask.required_runtime_profile_id}`);
  console.log(`Assigned Instance: ${bTask.assigned_instance_id}`);
  console.log(`Worker PID: ${bTask.worker_pid}`);
  console.log(`Resident PID: ${bTask.resident_pid}`);
  console.log(`Execution Command: ${bTask.execution_command}`);
  console.log(`Created At: ${bTask.created_at}`);
  console.log(`Executions Count: ${execs.length}`);
  for (const ex of execs) {
    console.log(`  -> Exec ID: ${ex.execution_id}, Agent: ${ex.agent_id}, Runtime: ${ex.runtime}, Worker PID: ${ex.worker_pid}, Status: ${ex.status}, Command: ${ex.execution_command}`);
  }
}

console.log('\n=== SEARCHING CODEBASE & TRANSCRIPTS FOR HERMES & ATLAS PRIME ===');
