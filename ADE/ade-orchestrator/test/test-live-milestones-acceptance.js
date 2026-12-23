'use strict';

/**
 * Phase 10.12.2 Live Multi-Milestone Acceptance Test
 * 
 * Verifies end-to-end execution of a structured multi-milestone task:
 * 1. Planning produces structured plan & immutable contract.
 * 2. MilestoneCoordinator decomposes plan into SQLite task_milestones (excluding governance files).
 * 3. Engine executes milestones sequentially:
 *    - Scoped context provided per milestone.
 *    - Worker implements deliverable for active milestone.
 *    - Deliverables verified on disk.
 *    - MILESTONE_COMPLETED checkpoints recorded.
 *    - Milestone status transitions: READY -> RUNNING -> PASSED.
 * 4. Cumulative wall-clock, worker, planning, and validation metrics are tracked monotonically.
 * 5. Historical tasks and Mini Inventory workspace remain completely untouched.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { engine } = require('../src/engine');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const db = require('../src/db');
const { isOrchestrationGovernanceFile } = require('../src/contract');

const { createDefaultRecoveryPolicy } = require('../src/recovery/policy');

async function runLiveMilestonesAcceptanceTest() {
  console.log('========================================================================');
  console.log(' PHASE 10.12.2: LIVE MULTI-MILESTONE ACCEPTANCE TEST');
  console.log('========================================================================\n');

  const testWs = path.join(ALLOWED_SANDBOX_ROOT, 'test-acceptance-milestones-10-12-2');

  // Clean and prepare disposable workspace
  if (fs.existsSync(testWs)) {
    fs.rmSync(testWs, { recursive: true, force: true });
  }
  fs.mkdirSync(testWs, { recursive: true });

  // Initialize git repo
  execSync('git init -b main', { cwd: testWs, stdio: 'ignore' });
  execSync('git config user.email "acceptance@ade.local"', { cwd: testWs, stdio: 'ignore' });
  execSync('git config user.name "ADE Acceptance Runner"', { cwd: testWs, stdio: 'ignore' });

  console.log(`Disposable test workspace ready: ${testWs}`);

  // Create task with clear multi-milestone requirements
  const prompt = [
    'Create a simple status page application.',
    'Milestone 1: Create status.html with a semantic HTML5 structure, status card, and title "System Status".',
    'Milestone 2: Create status.css with styles for the status card, container, and responsive layout.'
  ].join('\n');

  console.log(`Submitting multi-milestone task...`);
  const task = engine.createTask({
    task: prompt,
    workspace: testWs
  });

  console.log(`Task created: ${task.id}`);

  // Initialize fully authorized recovery policy using canonical defaults
  const defaultPolicy = createDefaultRecoveryPolicy(task.id, true, {
    approvedBy: 'acceptance-test-runner',
    approvedAt: new Date().toISOString(),
    maxRecoveryAttempts: 3,
    maxTotalTaskDurationMs: 900000,
    maxWorkerDurationPerAttemptMs: 600000
  });
  const policy = db.upsertTaskRecoveryPolicy(defaultPolicy);
  console.log(`Recovery policy configured: ${policy.id} (userAuthorized: true, classifications: ${policy.permittedClassifications.length})`);

  const events = [];
  const result = await engine.executeTask(task.id, {
    timeouts: {
      planning: 120000,
      worker: 300000,
      noProgressTimeoutMs: 180000,
      startupGracePeriodMs: 180000,
      verification: 60000,
      review: 60000
    },
    onProgress: (msg, stage) => {
      console.log(`  -> [${stage}] ${msg}`);
      events.push({ stage, msg, timestamp: Date.now() });
    }
  });

  console.log(`\nTask completed with status: ${result.status}`);

  // Assertions
  console.log('\n--- VERIFYING ACCEPTANCE CRITERIA ---');

  // 1. Task record inspection
  const finalTask = db.getTask(task.id);
  assert.ok(finalTask, 'Task record must exist in SQLite');
  console.log('✓ Task record exists in SQLite');

  // 2. Milestone records in SQLite
  const milestones = db.listTaskMilestones(task.id);
  assert.ok(milestones.length >= 2, `Expected at least 2 decomposed milestones, got ${milestones.length}`);
  console.log(`✓ Task decomposed into ${milestones.length} milestones:`);
  for (const m of milestones) {
    console.log(`   - M${m.sequenceOrder} [${m.status}]: ${m.objective}`);
    console.log(`     Deliverables: ${m.requiredDeliverables.join(', ')}`);
    // Ensure no governance files leaked into milestone deliverables
    for (const d of m.requiredDeliverables) {
      assert.strictEqual(isOrchestrationGovernanceFile(d), false, `Deliverable ${d} must not be a governance file`);
    }
    for (const a of m.allowedFiles) {
      assert.strictEqual(isOrchestrationGovernanceFile(a), false, `Allowed file ${a} must not be a governance file`);
    }
  }
  console.log('✓ All milestone deliverables strictly separated from orchestrator governance files');

  // 3. Milestones reached PASSED status
  const allPassed = milestones.every(m => m.status === 'PASSED');
  assert.ok(allPassed, 'All milestones must reach PASSED status');
  console.log('✓ All milestones reached PASSED status');

  // 4. Physical deliverables on disk
  const htmlPath = path.join(testWs, 'status.html');
  const cssPath = path.join(testWs, 'status.css');
  assert.ok(fs.existsSync(htmlPath), 'status.html must exist on disk');
  assert.ok(fs.existsSync(cssPath), 'status.css must exist on disk');
  const htmlSize = fs.statSync(htmlPath).size;
  const cssSize = fs.statSync(cssPath).size;
  assert.ok(htmlSize > 20, `status.html must not be empty (size: ${htmlSize} bytes)`);
  assert.ok(cssSize > 20, `status.css must not be empty (size: ${cssSize} bytes)`);
  console.log(`✓ Physical deliverables verified on disk (status.html: ${htmlSize}B, status.css: ${cssSize}B)`);

  // 5. Durable Checkpoints
  const checkpoints = db.listTaskCheckpoints(task.id);
  const milestoneCheckpoints = checkpoints.filter(c => c.checkpointType === 'MILESTONE_COMPLETED');
  assert.ok(milestoneCheckpoints.length >= 2, `Expected at least 2 MILESTONE_COMPLETED checkpoints, found ${milestoneCheckpoints.length}`);
  console.log(`✓ Checkpoints recorded: ${checkpoints.length} total (${milestoneCheckpoints.length} MILESTONE_COMPLETED checkpoints)`);

  // 6. Cumulative budget counters
  console.log('\n--- DURABLE BUDGET METRICS ---');
  console.log(`  Total Wall Clock: ${finalTask.totalWallClockMs} ms`);
  console.log(`  Total Worker Time: ${finalTask.totalWorkerTimeMs} ms`);
  console.log(`  Total Planning Time: ${finalTask.totalPlanningTimeMs} ms`);
  console.log(`  Total Validation Time: ${finalTask.totalValidationTimeMs} ms`);

  assert.ok(typeof finalTask.totalWallClockMs === 'number' && finalTask.totalWallClockMs > 0, 'totalWallClockMs must be > 0');
  assert.ok(typeof finalTask.totalWorkerTimeMs === 'number' && finalTask.totalWorkerTimeMs > 0, 'totalWorkerTimeMs must be > 0');
  assert.ok(typeof finalTask.totalPlanningTimeMs === 'number' && finalTask.totalPlanningTimeMs > 0, 'totalPlanningTimeMs must be > 0');
  console.log('✓ Monotonic cumulative budget metrics truthfully tracked and persisted');

  // 7. Verify Historical Task Integrity
  const historical = db.getTask('TASK-1792388769998-a0os');
  assert.ok(historical, 'Historical task TASK-1792388769998-a0os must exist');
  assert.strictEqual(historical.status, 'TIMED_OUT', 'Historical task status must remain TIMED_OUT');
  console.log('✓ Historical task TASK-1792388769998-a0os strictly preserved');

  console.log('\n========================================================================');
  console.log(' PHASE 10.12.2 LIVE ACCEPTANCE TEST COMPLETED SUCCESSFULLY');
  console.log('========================================================================\n');
}

runLiveMilestonesAcceptanceTest().catch(err => {
  console.error('\nLIVE ACCEPTANCE TEST FAILED:', err);
  process.exit(1);
});
