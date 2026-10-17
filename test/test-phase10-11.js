/**
 * Phase 10.11 Comprehensive Acceptance & Regression Test Suite
 * Tests Resumable Agent Execution, Persistent Checkpoints, Adaptive Execution Budget,
 * Progress-Aware Watchdog, Two-Phase Confirmation, and Workspace Mutation Lock Protection.
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const {
  getDb,
  getTask,
  upsertTask,
  createExecutionAttempt,
  updateExecutionAttempt,
  getExecutionAttempt,
  listExecutionAttempts,
  getLatestExecutionAttempt,
  createTaskCheckpoint,
  getTaskCheckpoint,
  getLatestTaskCheckpoint,
  listTaskCheckpoints,
  createResumeConfirmationToken,
  verifyAndConsumeResumeConfirmationToken
} = require('../src/db');
const { deriveExecutionBudget } = require('../src/execution-budget');
const {
  captureWorkspaceSnapshot,
  compareSnapshots,
  saveExecutionCheckpoint
} = require('../src/checkpoint-service');
const {
  defaultResumeEligibilityEvaluator,
  RESUME_ELIGIBILITY_STATUS
} = require('../src/resume-evaluator');
const {
  ResumeCoordinator,
  defaultResumeCoordinator
} = require('../src/resume-coordinator');
const { defaultWorkspaceLockManager } = require('../src/workspace-lock');
const { runProcess } = require('../src/process');

async function runTests() {
  console.log('===============================================================');
  console.log('   PHASE 10.11: RESUMABLE AGENT EXECUTION ACCEPTANCE SUITE     ');
  console.log('===============================================================');

  let passed = 0;
  let failed = 0;

  const app = await buildApp({ port: 3098, logger: false });
  const sessionToken = getOrCreateSessionToken();
  const authHeaders = {
    host: '127.0.0.1:3098',
    'x-session-token': sessionToken,
    'x-requested-with': 'XMLHttpRequest',
    'content-type': 'application/json'
  };

  const testCases = [
    // -------------------------------------------------------------------------
    // TEST 1: Checkpoint Capture, File Hashing, and Snapshot Diffing
    // -------------------------------------------------------------------------
    {
      name: '1. Checkpoint capture, workspace file hashing, and snapshot diffing',
      fn: async () => {
        const testDir = path.join(ALLOWED_SANDBOX_ROOT, `test-chk-snapshot-${Date.now()}`);
        fs.mkdirSync(testDir, { recursive: true });

        try {
          // Create initial workspace files
          fs.writeFileSync(path.join(testDir, 'index.html'), '<!DOCTYPE html><html><body>Test</body></html>', 'utf8');
          fs.writeFileSync(path.join(testDir, 'style.css'), 'body { background: #000; }', 'utf8');

          const snap1 = captureWorkspaceSnapshot(testDir);
          assert.strictEqual(snap1.fileCount, 2, 'Should index 2 files');
          assert(snap1.files['index.html'], 'Should contain index.html');
          assert(snap1.files['style.css'], 'Should contain style.css');
          assert(snap1.files['index.html'].sha256, 'Should generate SHA256 hash');

          // Mutate workspace: modify index.html, delete style.css, add app.js
          fs.writeFileSync(path.join(testDir, 'index.html'), '<!DOCTYPE html><html><body>Modified</body></html>', 'utf8');
          fs.unlinkSync(path.join(testDir, 'style.css'));
          fs.writeFileSync(path.join(testDir, 'app.js'), 'console.log("hello");', 'utf8');

          const snap2 = captureWorkspaceSnapshot(testDir);
          const diff = compareSnapshots(snap1, snap2);

          assert.strictEqual(diff.hasChanges, true, 'Should detect changes');
          assert.deepStrictEqual(diff.added, ['app.js'], 'Should detect added file');
          assert.deepStrictEqual(diff.modified, ['index.html'], 'Should detect modified file');
          assert.deepStrictEqual(diff.deleted, ['style.css'], 'Should detect deleted file');

          // Save durable execution checkpoint
          upsertTask({
            id: 'TASK-TEST-CHK-1',
            prompt: 'Test checkpoint snapshot',
            workspace: testDir,
            status: 'TIMED_OUT'
          });

          const chk = saveExecutionCheckpoint({
            taskId: 'TASK-TEST-CHK-1',
            checkpointType: 'TIMEOUT_PRESERVATION',
            stage: 'TIMED_OUT',
            projectRoot: testDir,
            workspaceRoot: testDir,
            lastMilestone: 'Preserved snapshot after timeout',
            pendingCriteria: ['Add responsive styling']
          });

          assert(chk.id.startsWith('CHK-'), 'Checkpoint ID should have CHK- prefix');
          const retrieved = getTaskCheckpoint('TASK-TEST-CHK-1', chk.id);
          assert.strictEqual(retrieved.id, chk.id, 'Should retrieve persisted checkpoint');
          assert.strictEqual(retrieved.workspaceSnapshot.fileCount, 2, 'Snapshot in checkpoint should have 2 files');
        } finally {
          fs.rmSync(testDir, { recursive: true, force: true });
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST 2: Adaptive Execution Budget Derivation
    // -------------------------------------------------------------------------
    {
      name: '2. Adaptive execution budget profiles and deadlines',
      fn: async () => {
        // 2a. Standalone HTML workload
        const htmlBudget = deriveExecutionBudget({
          projectIntelligence: { profileId: 'generic-polyglot' },
          userIntent: { deliverableType: 'standalone-html' },
          taskPlan: { taskDescription: 'Create landing page with single HTML file' }
        });
        assert.strictEqual(htmlBudget.category, 'standalone-html');
        assert.strictEqual(htmlBudget.workerTimeoutMs, 720000, 'Standalone HTML must have 12m (720s) budget');
        assert.strictEqual(htmlBudget.workerSoftDeadlineMs, 576000, 'Soft deadline should be 80% of budget');
        assert.strictEqual(htmlBudget.maxSoftExtensions, 2, 'Should allow 2 soft extensions');

        // 2b. Small bugfix workload
        const bugfixBudget = deriveExecutionBudget({
          userIntent: { deliverableType: 'code-change' },
          taskPlan: { taskDescription: 'Fix CSS button padding bug in login.css' }
        });
        assert.strictEqual(bugfixBudget.category, 'small-bugfix');
        assert.strictEqual(bugfixBudget.workerTimeoutMs, 300000, 'Small bugfix should have 5m budget');

        // 2c. React frontend workload
        const reactBudget = deriveExecutionBudget({
          projectIntelligence: { profileId: 'react-frontend-node' },
          userIntent: { deliverableType: 'full-application' }
        });
        assert.strictEqual(reactBudget.category, 'react-frontend');
        assert.strictEqual(reactBudget.workerTimeoutMs, 1200000, 'React frontend should have 20m budget');

        // 2d. User overrides honored
        const overrideBudget = deriveExecutionBudget({
          userOverrides: { worker: 1200000 }
        });
        assert.strictEqual(overrideBudget.workerTimeoutMs, 1200000, 'User override should take precedence');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 3: Resume Eligibility Evaluator (All 4 Statuses)
    // -------------------------------------------------------------------------
    {
      name: '3. Resume eligibility evaluator across all 4 qualification states',
      fn: async () => {
        const testDir = path.join(ALLOWED_SANDBOX_ROOT, `test-eval-${Date.now()}`);
        fs.mkdirSync(testDir, { recursive: true });
        fs.writeFileSync(path.join(testDir, 'index.html'), '<h1>Test</h1>', 'utf8');

        try {
          const taskId = `TASK-EVAL-${Date.now()}`;
          upsertTask({
            id: taskId,
            prompt: 'Create landing page',
            workspace: testDir,
            status: 'TIMED_OUT',
            projectRoots: { workspaceRoot: testDir, projectRoot: testDir },
            contract: {
              contractHash: 'hash-abc',
              targetFiles: ['index.html'],
              acceptanceCriteria: ['Must render title', 'Must render button']
            }
          });

          // Checkpoint 1: TIMEOUT_PRESERVATION
          saveExecutionCheckpoint({
            taskId,
            checkpointType: 'TIMEOUT_PRESERVATION',
            stage: 'TIMED_OUT',
            projectRoot: testDir,
            workspaceRoot: testDir,
            contractHash: 'hash-abc',
            lastMilestone: 'Timed out during worker implementation',
            pendingCriteria: ['Must render button']
          });

          // 3a. Status: RESUME_AVAILABLE
          const evalAvailable = defaultResumeEligibilityEvaluator.evaluate(taskId);
          assert.strictEqual(evalAvailable.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_AVAILABLE);
          assert.strictEqual(evalAvailable.canResume, true);
          assert.strictEqual(evalAvailable.preservedDeliverables.length, 1);
          assert.strictEqual(evalAvailable.pendingCriteria.length, 1);

          // 3b. Status: RESUME_REQUIRES_RECONCILIATION (External drift detected)
          // Add untracked external file
          fs.writeFileSync(path.join(testDir, 'untracked.js'), 'console.log("drift");', 'utf8');
          const evalDrift = defaultResumeEligibilityEvaluator.evaluate(taskId);
          assert.strictEqual(evalDrift.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_REQUIRES_RECONCILIATION);
          assert(evalDrift.reasons.some(r => r.includes('External file modifications') || r.includes('drift')));
          fs.unlinkSync(path.join(testDir, 'untracked.js')); // restore

          // 3c. Status: RESUME_BLOCKED (Active lock held by competing task)
          defaultWorkspaceLockManager.acquireMutationLock(testDir, 'COMPETING-TASK-123');
          const evalLocked = defaultResumeEligibilityEvaluator.evaluate(taskId);
          assert.strictEqual(evalLocked.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_BLOCKED);
          assert(evalLocked.reasons.some(r => r.includes('locked by active task')));
          defaultWorkspaceLockManager.releaseMutationLock(testDir, 'COMPETING-TASK-123');

          // 3d. Status: RESUME_UNSUPPORTED (Task completed with no pending criteria)
          const completedTaskId = `TASK-COMPLETED-${Date.now()}`;
          upsertTask({
            id: completedTaskId,
            prompt: 'Finished task',
            workspace: testDir,
            status: 'COMPLETED',
            projectRoots: { workspaceRoot: testDir, projectRoot: testDir },
            contract: { targetFiles: ['index.html'], acceptanceCriteria: [] }
          });
          const evalUnsupported = defaultResumeEligibilityEvaluator.evaluate(completedTaskId);
          assert.strictEqual(evalUnsupported.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_UNSUPPORTED);
          assert.strictEqual(evalUnsupported.canResume, false);
        } finally {
          fs.rmSync(testDir, { recursive: true, force: true });
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST 4: Two-Phase Resume Confirmation & Token Single-Use Protection
    // -------------------------------------------------------------------------
    {
      name: '4. Two-phase resume preview, token verification, and replay protection',
      fn: async () => {
        const testDir = path.join(ALLOWED_SANDBOX_ROOT, `test-twophase-${Date.now()}`);
        fs.mkdirSync(testDir, { recursive: true });
        fs.writeFileSync(path.join(testDir, 'app.html'), '<div>App</div>', 'utf8');

        try {
          const taskId = `TASK-TWOPHASE-${Date.now()}`;
          upsertTask({
            id: taskId,
            prompt: 'Build web application',
            workspace: testDir,
            status: 'TIMED_OUT',
            projectRoots: { workspaceRoot: testDir, projectRoot: testDir },
            contract: { targetFiles: ['app.html'], acceptanceCriteria: ['Requirement A'] }
          });

          saveExecutionCheckpoint({
            taskId,
            checkpointType: 'TIMEOUT_PRESERVATION',
            stage: 'TIMED_OUT',
            projectRoot: testDir,
            workspaceRoot: testDir,
            pendingCriteria: ['Requirement A']
          });

          // Phase 1: Preview Resume
          const coordinator = new ResumeCoordinator();
          const preview = await coordinator.previewResume(taskId);
          assert.strictEqual(preview.success, true);
          assert(preview.confirmationToken.startsWith('RTOK-'), 'Token must start with RTOK-');
          assert(preview.budget.workerTimeoutMs > 0);

          // Phase 2: Confirm Resume
          const result = await coordinator.confirmResume(taskId, preview.confirmationToken, { async: true });
          assert.strictEqual(result.success, true);
          assert.strictEqual(result.status, 'RESUMING');
          assert(result.attemptNumber >= 1);

          // Attempt replay with consumed token (Must throw)
          let replayError = null;
          try {
            await coordinator.confirmResume(taskId, preview.confirmationToken, { async: true });
          } catch (err) {
            replayError = err;
          }
          assert(replayError, 'Replay with consumed token must throw');
          assert(
            replayError.message.includes('already been used') ||
            replayError.message.includes('already consumed') ||
            replayError.code === 'RESUME_TOKEN_ALREADY_USED'
          );

          // Release lock acquired by confirmResume
          defaultWorkspaceLockManager.releaseMutationLock(testDir, taskId);
        } finally {
          fs.rmSync(testDir, { recursive: true, force: true });
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST 5: Progress-Aware Watchdog (Soft Extensions & Hard Deadline)
    // -------------------------------------------------------------------------
    {
      name: '5. Progress-aware watchdog, soft deadline warning, and hard deadline termination',
      fn: async () => {
        let softDeadlineTriggered = false;

        // Run a short node script that sleeps for 2 seconds with a 1-second timeout
        const script = `
          setTimeout(() => {
            console.log("Finished late");
          }, 3000);
        `;

        const start = Date.now();
        const result = await runProcess(
          process.execPath,
          ['-e', script],
          process.cwd(),
          {
            timeoutMs: 1200,
            hardDeadlineMs: 1200,
            softDeadlineMs: 600,
            onSoftDeadline: () => {
              softDeadlineTriggered = true;
            }
          }
        );
        const elapsed = Date.now() - start;

        assert.strictEqual(result.timedOut, true, 'Process must be marked timed out');
        assert(softDeadlineTriggered, 'Soft deadline callback should have fired');
        assert(elapsed >= 1000 && elapsed <= 2500, `Process should be killed around deadline (elapsed: ${elapsed}ms)`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST 6: Server HTTP API Endpoints for Attempts, Checkpoints & Resume
    // -------------------------------------------------------------------------
    {
      name: '6. Server HTTP endpoints for execution attempts, checkpoints, preview & confirm',
      fn: async () => {
        const testDir = path.join(ALLOWED_SANDBOX_ROOT, `test-api-${Date.now()}`);
        fs.mkdirSync(testDir, { recursive: true });
        fs.writeFileSync(path.join(testDir, 'index.html'), '<h1>API</h1>', 'utf8');

        try {
          const taskId = `TASK-API-${Date.now()}`;
          upsertTask({
            id: taskId,
            prompt: 'Test server endpoints',
            workspace: testDir,
            status: 'TIMED_OUT',
            projectRoots: { workspaceRoot: testDir, projectRoot: testDir },
            contract: { targetFiles: ['index.html'], acceptanceCriteria: ['Criteria 1'] }
          });

          createExecutionAttempt({
            taskId,
            status: 'TIMED_OUT',
            stage: 'IMPLEMENTING',
            agentId: 'antigravity',
            provider: 'Google Antigravity CLI',
            durationMs: 180000,
            timeoutReason: 'Worker timed out'
          });

          saveExecutionCheckpoint({
            taskId,
            checkpointType: 'TIMEOUT_PRESERVATION',
            stage: 'TIMED_OUT',
            projectRoot: testDir,
            workspaceRoot: testDir,
            pendingCriteria: ['Criteria 1']
          });

          // 6a. GET /api/tasks/:id/attempts
          const attemptsRes = await app.inject({
            method: 'GET',
            url: `/api/tasks/${taskId}/attempts`,
            headers: authHeaders
          });
          assert.strictEqual(attemptsRes.statusCode, 200);
          const attemptsBody = JSON.parse(attemptsRes.body);
          assert.strictEqual(attemptsBody.count, 1);
          assert.strictEqual(attemptsBody.attempts[0].status, 'TIMED_OUT');

          // 6b. GET /api/tasks/:id/checkpoints
          const chkRes = await app.inject({
            method: 'GET',
            url: `/api/tasks/${taskId}/checkpoints`,
            headers: authHeaders
          });
          assert.strictEqual(chkRes.statusCode, 200);
          const chkBody = JSON.parse(chkRes.body);
          assert.strictEqual(chkBody.count, 1);
          assert.strictEqual(chkBody.checkpoints[0].checkpointType, 'TIMEOUT_PRESERVATION');

          // 6c. GET /api/tasks/:id/resume-eligibility
          const eligRes = await app.inject({
            method: 'GET',
            url: `/api/tasks/${taskId}/resume-eligibility`,
            headers: authHeaders
          });
          assert.strictEqual(eligRes.statusCode, 200);
          const eligBody = JSON.parse(eligRes.body);
          assert.strictEqual(eligBody.evaluation.eligibility, 'RESUME_AVAILABLE');

          // 6d. POST /api/tasks/:id/resume/preview
          const prevRes = await app.inject({
            method: 'POST',
            url: `/api/tasks/${taskId}/resume/preview`,
            headers: authHeaders,
            payload: {}
          });
          assert.strictEqual(prevRes.statusCode, 200);
          const prevBody = JSON.parse(prevRes.body);
          assert(prevBody.confirmationToken);

          // 6e. POST /api/tasks/:id/resume/confirm
          const confRes = await app.inject({
            method: 'POST',
            url: `/api/tasks/${taskId}/resume/confirm`,
            headers: authHeaders,
            payload: { token: prevBody.confirmationToken, async: true }
          });
          assert.strictEqual(confRes.statusCode, 200);
          const confBody = JSON.parse(confRes.body);
          assert.strictEqual(confBody.status, 'RESUMING');

          // Release lock
          defaultWorkspaceLockManager.releaseMutationLock(testDir, taskId);
        } finally {
          fs.rmSync(testDir, { recursive: true, force: true });
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST 7: Historical Task Invariance Check
    // -------------------------------------------------------------------------
    {
      name: '7. Historical tasks TASK-1792249825496-45ol and TASK-1792220766358-co0z remain unmutated',
      fn: async () => {
        const histTimeoutTask = getTask('TASK-1792249825496-45ol');
        if (histTimeoutTask) {
          assert.strictEqual(histTimeoutTask.status, 'TIMED_OUT', 'Historical task status must remain TIMED_OUT');
          assert.strictEqual(histTimeoutTask.error?.code, 'WORKER_TIMEOUT');
        }

        const histReviewTask = getTask('TASK-1792220766358-co0z');
        if (histReviewTask) {
          assert.strictEqual(histReviewTask.status, 'NEEDS_HUMAN_REVIEW', 'Historical task status must remain NEEDS_HUMAN_REVIEW');
        }
      }
    }
  ];

  for (const tc of testCases) {
    try {
      await tc.fn();
      console.log(`  ✓ ${tc.name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ ${tc.name}`);
      console.error(`    ${err.stack || err.message}`);
      failed++;
    }
  }

  await app.close();

  console.log('---------------------------------------------------------------');
  console.log(`Total: ${testCases.length} | Passed: ${passed} | Failed: ${failed}`);
  console.log('---------------------------------------------------------------');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
