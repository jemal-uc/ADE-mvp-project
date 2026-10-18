/**
 * Phase 10.11.2 Acceptance & Regression Test Suite
 * Tests:
 * 1. 180s Worker budget with startup silence protection (>36s)
 * 2. Startup grace period vs genuine inactivity timeout
 * 3. Hard deadline enforcement
 * 4. Correct timeout reason persistence (STARTUP_INACTIVITY_TIMEOUT, NO_PROGRESS_TIMEOUT, HARD_DEADLINE_TIMEOUT)
 * 5. Resume evaluation after terminal status transition
 * 6. Stale stored resume eligibility reconciliation
 * 7. Zero-deliverable retry from validated plan (RETRY_FROM_VALIDATED_PLAN)
 * 8. Unauthorized workspace rejection
 * 9. Concurrent resume lock prevention
 * 10. Incompatible npm test configuration guard
 * 11. Static HTML document auto-validation
 * 12. History pagination beyond 1,000 tasks
 * 13. Task ID and keyword search
 * 14. Status and workspace filtering
 * 15. Runtime Git metadata accuracy
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');
const { ALLOWED_SANDBOX_ROOT, resolveGitCommit, COMMIT_ID, BUILD_ID } = require('../src/config');
const {
  getDb,
  getTask,
  upsertTask,
  listTasks,
  countTasks,
  createExecutionAttempt,
  getExecutionAttempt,
  getLatestTaskCheckpoint
} = require('../src/db');
const { deriveExecutionBudget } = require('../src/execution-budget');
const { runProcess } = require('../src/process');
const { defaultResumeEligibilityEvaluator, RESUME_ELIGIBILITY_STATUS } = require('../src/resume-evaluator');
const { defaultResumeCoordinator } = require('../src/resume-coordinator');
const { defaultWorkspaceLockManager } = require('../src/workspace-lock');
const { runValidation } = require('../src/testing');

async function runTests() {
  console.log('===============================================================');
  console.log('  PHASE 10.11.2: RUNTIME RELIABILITY & RECOVERY ACCEPTANCE SUITE');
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
    // TEST 1: 180s Worker Budget Startup Silence Protection
    // -------------------------------------------------------------------------
    {
      name: '1. 180s Worker budget derives startup grace period >= 90s (protects 36s silence)',
      fn: async () => {
        const budget = deriveExecutionBudget({
          userOverrides: { worker: 180000 }
        });

        assert.strictEqual(budget.workerTimeoutMs, 180000, 'Worker timeout must be 180s (180000ms)');
        assert.strictEqual(budget.workerSoftDeadlineMs, 144000, 'Soft deadline must be 80% (144000ms)');
        assert(budget.startupGracePeriodMs >= 90000, `Startup grace period must be >= 90s to protect initial thinking, got: ${budget.startupGracePeriodMs}ms`);
        assert.strictEqual(budget.startupGracePeriodMs, 108000, `Expected 60% of 180s = 108000ms, got: ${budget.startupGracePeriodMs}ms`);
        assert(budget.noProgressTimeoutMs >= 60000, `Inactivity timeout must be >= 60s, got: ${budget.noProgressTimeoutMs}ms`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST 2: Process Startup Silence Survives Initial Inactivity Cutoff
    // -------------------------------------------------------------------------
    {
      name: '2. Subprocess survives past former inactivity cutoff when within startup grace period',
      fn: async () => {
        // Run a silent node process that sleeps for 1200ms with startup grace of 2000ms and inactivity limit of 600ms
        const nodeScript = 'setTimeout(() => process.exit(0), 1200)';
        const start = Date.now();
        const res = await runProcess(
          process.execPath,
          ['-e', nodeScript],
          process.cwd(),
          {
            timeoutMs: 4000,
            startupGracePeriodMs: 2000, // Grace period: 2000ms
            noProgressTimeoutMs: 600    // Inactivity cutoff: 600ms (would have fired after 600ms without startup grace)
          }
        );
        const elapsed = Date.now() - start;

        assert.strictEqual(res.code, 0, `Process should exit with code 0, got: ${res.code}`);
        assert.strictEqual(res.timedOut, false, 'Process must NOT time out during startup grace');
        assert(elapsed >= 1100, `Process ran full sleep duration (${elapsed}ms)`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST 3: Startup Inactivity Watchdog Trigger Classification
    // -------------------------------------------------------------------------
    {
      name: '3. Watchdog classifies genuine startup silence expiration as STARTUP_INACTIVITY_TIMEOUT',
      fn: async () => {
        // Silent process that sleeps for 3000ms with startup grace of 1000ms
        const nodeScript = 'setTimeout(() => process.exit(0), 3000)';
        const res = await runProcess(
          process.execPath,
          ['-e', nodeScript],
          process.cwd(),
          {
            timeoutMs: 5000,
            startupGracePeriodMs: 1000,
            noProgressTimeoutMs: 1000
          }
        );

        assert.strictEqual(res.timedOut, true, 'Process must time out');
        assert.strictEqual(res.terminationTrigger, 'STARTUP_INACTIVITY_TIMEOUT', `Expected STARTUP_INACTIVITY_TIMEOUT, got: ${res.terminationTrigger}`);
        assert(res.durationMs >= 900 && res.durationMs <= 2200, `Duration should be near startup grace period (~1000ms), got: ${res.durationMs}ms`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST 4: Active Progress Stall Classification
    // -------------------------------------------------------------------------
    {
      name: '4. Watchdog classifies post-progress stall as NO_PROGRESS_TIMEOUT',
      fn: async () => {
        // Process outputs data initially at 100ms, then stalls
        const nodeScript = 'console.log("INITIAL_PROGRESS_COMMENCED"); setTimeout(() => process.exit(0), 4000);';
        const res = await runProcess(
          process.execPath,
          ['-e', nodeScript],
          process.cwd(),
          {
            timeoutMs: 6000,
            startupGracePeriodMs: 3000,
            noProgressTimeoutMs: 1200
          }
        );

        assert.strictEqual(res.timedOut, true, 'Process must time out');
        assert.strictEqual(res.terminationTrigger, 'NO_PROGRESS_TIMEOUT', `Expected NO_PROGRESS_TIMEOUT, got: ${res.terminationTrigger}`);
        assert.strictEqual(res.lastProgressType, 'OUTPUT', `Last progress type should be OUTPUT, got: ${res.lastProgressType}`);
        assert(res.stdout.includes('INITIAL_PROGRESS_COMMENCED'), 'Output was captured before stall');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 5: Hard Deadline Enforcement
    // -------------------------------------------------------------------------
    {
      name: '5. Watchdog enforces non-negotiable hard deadline when active progress continues',
      fn: async () => {
        // Process continuously outputs data every 100ms
        const nodeScript = 'const interval = setInterval(() => console.log("BUSY"), 100); setTimeout(() => clearInterval(interval), 4000);';
        const res = await runProcess(
          process.execPath,
          ['-e', nodeScript],
          process.cwd(),
          {
            timeoutMs: 1500,
            hardDeadlineMs: 1500,
            maxSoftExtensions: 0,
            startupGracePeriodMs: 1000,
            noProgressTimeoutMs: 1000
          }
        );

        assert.strictEqual(res.timedOut, true, 'Process must time out');
        assert.strictEqual(res.terminationTrigger, 'HARD_DEADLINE_TIMEOUT', `Expected HARD_DEADLINE_TIMEOUT, got: ${res.terminationTrigger}`);
        assert(res.durationMs >= 1400 && res.durationMs <= 2600, `Elapsed should be near hard deadline (1500ms), got: ${res.durationMs}ms`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST 6: Atomic Timeout State Ordering & Eligibility Evaluation
    // -------------------------------------------------------------------------
    {
      name: '6. Evaluator evaluates resume eligibility after terminal status TIMED_OUT is persisted',
      fn: async () => {
        const testTaskId = `TEST-TIMEOUT-ORDER-${Date.now()}`;
        const sandboxRoot = ALLOWED_SANDBOX_ROOT;
        if (!fs.existsSync(sandboxRoot)) fs.mkdirSync(sandboxRoot, { recursive: true });

        // Create task initially in TIMED_OUT state
        upsertTask({
          id: testTaskId,
          prompt: 'Create static test deliverable',
          workspace: sandboxRoot,
          status: 'TIMED_OUT',
          contract: {
            contractHash: 'testhash123',
            targetFiles: ['test.html'],
            acceptanceCriteria: ['Valid test file']
          }
        });

        const evalResult = defaultResumeEligibilityEvaluator.evaluate(testTaskId);
        assert.strictEqual(evalResult.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_AVAILABLE, `Eligible status expected, got: ${evalResult.eligibility}`);
        assert.strictEqual(evalResult.canResume, true, 'canResume should be true');
        assert.strictEqual(evalResult.recommendedStrategy, 'RETRY_FROM_VALIDATED_PLAN', `Should recommend RETRY_FROM_VALIDATED_PLAN for empty directory, got: ${evalResult.recommendedStrategy}`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST 7: Stale Resume Eligibility Reconciliation
    // -------------------------------------------------------------------------
    {
      name: '7. Stale stored resumeEligibility in database reconciles automatically',
      fn: async () => {
        const staleTaskId = `TEST-STALE-RECONCILE-${Date.now()}`;
        const sandboxRoot = ALLOWED_SANDBOX_ROOT;

        // Persist with stale RESUME_BLOCKED
        upsertTask({
          id: staleTaskId,
          prompt: 'Build landing page',
          workspace: sandboxRoot,
          status: 'TIMED_OUT',
          resumeEligibility: 'RESUME_BLOCKED',
          contract: {
            contractHash: 'stalehash456',
            targetFiles: ['index.html'],
            acceptanceCriteria: ['Pass check']
          }
        });

        // Query before reconciliation
        const before = getTask(staleTaskId);
        assert.strictEqual(before.resumeEligibility, 'RESUME_BLOCKED', 'Should initially have stale status');

        // Evaluate with reconcile option
        const result = defaultResumeEligibilityEvaluator.evaluate(staleTaskId, { reconcile: true });
        assert.strictEqual(result.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_AVAILABLE, 'Evaluator should find it available');

        // Query after reconciliation
        const after = getTask(staleTaskId);
        assert.strictEqual(after.resumeEligibility, RESUME_ELIGIBILITY_STATUS.RESUME_AVAILABLE, 'Task in SQLite should now be reconciled to RESUME_AVAILABLE');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 8: Zero-Deliverable Retry from Validated Plan
    // -------------------------------------------------------------------------
    {
      name: '8. Checkpoint with zero preserved files recommends RETRY_FROM_VALIDATED_PLAN with truthful instructions',
      fn: async () => {
        const retryTaskId = `TEST-RETRY-PLAN-${Date.now()}`;
        const sandboxRoot = ALLOWED_SANDBOX_ROOT;

        upsertTask({
          id: retryTaskId,
          prompt: 'Build standalone website',
          workspace: sandboxRoot,
          status: 'TIMED_OUT',
          resumeEligibility: 'RESUME_AVAILABLE',
          contract: {
            contractHash: 'retryplan789',
            targetFiles: ['app.html'],
            acceptanceCriteria: ['Responsive layout']
          }
        });

        const preview = await defaultResumeCoordinator.previewResume(retryTaskId);
        assert.strictEqual(preview.success, true, 'Preview should succeed');
        assert.strictEqual(preview.recommendedStrategy, 'RETRY_FROM_VALIDATED_PLAN', `Should recommend RETRY_FROM_VALIDATED_PLAN, got: ${preview.recommendedStrategy}`);
        assert.strictEqual(preview.preservedDeliverables.length, 0, 'Preserved deliverables count should be 0');
        assert(preview.instructions.toLowerCase().includes('zero files were preserved'), `Instructions must acknowledge zero files, got: ${preview.instructions}`);
        assert(preview.confirmationToken, 'Must generate confirmation token');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 9: Unauthorized Workspace Rejection
    // -------------------------------------------------------------------------
    {
      name: '9. Resume evaluation rejects unauthorized workspace escaping sandbox roots',
      fn: async () => {
        const rogueTaskId = `TEST-ROGUE-WS-${Date.now()}`;
        upsertTask({
          id: rogueTaskId,
          prompt: 'Escape root',
          workspace: 'C:\\Windows\\System32',
          status: 'TIMED_OUT',
          contract: {
            contractHash: 'rogue123',
            targetFiles: ['cmd.exe']
          }
        });

        const evalResult = defaultResumeEligibilityEvaluator.evaluate(rogueTaskId);
        assert.strictEqual(evalResult.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_BLOCKED, 'Must block unauthorized workspace');
        assert.strictEqual(evalResult.canResume, false, 'canResume must be false');
        assert(evalResult.reasons.some(r => r.includes('not authorized')), 'Reason must state workspace is not authorized');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 10: Concurrent Resume Prevention
    // -------------------------------------------------------------------------
    {
      name: '10. Lock manager prevents concurrent resume when workspace is locked',
      fn: async () => {
        const lockTaskId = `TEST-LOCK-${Date.now()}`;
        const sandboxRoot = ALLOWED_SANDBOX_ROOT;

        upsertTask({
          id: lockTaskId,
          prompt: 'Concurrent resume task',
          workspace: sandboxRoot,
          status: 'TIMED_OUT',
          contract: {
            contractHash: 'locktest1',
            targetFiles: ['page.html']
          }
        });

        // Simulate competing lock held by another task
        defaultWorkspaceLockManager.acquireMutationLock(sandboxRoot, 'COMPETING-TASK-999');

        try {
          const evalResult = defaultResumeEligibilityEvaluator.evaluate(lockTaskId);
          assert.strictEqual(evalResult.eligibility, RESUME_ELIGIBILITY_STATUS.RESUME_BLOCKED, 'Must block resume when workspace is locked');
          assert(evalResult.reasons.some(r => r.includes('locked by active task')), 'Reason must mention locked workspace');
        } finally {
          defaultWorkspaceLockManager.releaseMutationLock(sandboxRoot, 'COMPETING-TASK-999');
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST 11: Incompatible npm test Preflight Error
    // -------------------------------------------------------------------------
    {
      name: '11. Explicit npm test on project without package.json produces actionable preflight error',
      fn: async () => {
        const emptyDir = path.join(ALLOWED_SANDBOX_ROOT, `empty-test-${Date.now()}`);
        if (!fs.existsSync(emptyDir)) fs.mkdirSync(emptyDir, { recursive: true });

        const result = await runValidation({
          workspace: emptyDir,
          testCmd: 'npm test',
          contract: { targetFiles: ['index.html'] }
        });

        assert.strictEqual(result.passed, false, 'Validation must fail');
        assert.strictEqual(result.status, 'TEST_ENVIRONMENT_ERROR', `Status should be TEST_ENVIRONMENT_ERROR, got: ${result.status}`);
        assert(result.output.includes('requires a Node.js project, but package.json not found'), `Expected actionable message, got: ${result.output}`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST 12: Static HTML Auto-Validation without package.json
    // -------------------------------------------------------------------------
    {
      name: '12. Static HTML auto-validation executes document & asset verification when testCmd is empty',
      fn: async () => {
        const htmlDir = path.join(ALLOWED_SANDBOX_ROOT, `html-autoval-${Date.now()}`);
        if (!fs.existsSync(htmlDir)) fs.mkdirSync(htmlDir, { recursive: true });

        const htmlFile = path.join(htmlDir, 'index.html');
        fs.writeFileSync(
          htmlFile,
          '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Test</title></head><body><h1>Hello</h1></body></html>',
          'utf8'
        );

        // Run validation with empty testCmd (auto-detect)
        const result = await runValidation({
          workspace: htmlDir,
          testCmd: '',
          projectIntelligence: { profileId: 'web-static-html' },
          contract: { targetFiles: ['index.html'] }
        });

        assert.strictEqual(result.passed, true, `HTML document validation should pass: ${result.output}`);
        assert.strictEqual(result.strategy, 'html_document_validation', `Expected html_document_validation, got: ${result.strategy}`);
        assert(result.output.includes('HTML5 document structure is valid'), `Expected HTML5 document structure validation, got: ${result.output}`);
        assert(result.output.includes('[PASS] Responsive viewport meta tag configured'), 'Viewport passed');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 13: History Pagination Beyond 1,000 Tasks
    // -------------------------------------------------------------------------
    {
      name: '13. Server-driven pagination handles database with >1,000 tasks correctly',
      fn: async () => {
        const total = countTasks({});
        assert(total >= 1000, `Database must contain >= 1000 tasks for audit benchmark, got: ${total}`);

        // Page 1 with limit 25
        const page1 = listTasks({ limit: 25, offset: 0 });
        assert.strictEqual(page1.length, 25, 'Page 1 should return exactly 25 tasks');

        // Page 2 with limit 25
        const page2 = listTasks({ limit: 25, offset: 25 });
        assert.strictEqual(page2.length, 25, 'Page 2 should return exactly 25 tasks');

        // Check stable descending order
        assert(new Date(page1[0].createdAt) >= new Date(page1[24].createdAt), 'Page 1 must be ordered by created_at DESC');
        assert(new Date(page1[24].createdAt) >= new Date(page2[0].createdAt), 'Page 1 last task must be newer than Page 2 first task');
        assert.notStrictEqual(page1[0].id, page2[0].id, 'Page 1 and Page 2 must not overlap');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 14: Task ID and Prompt Search
    // -------------------------------------------------------------------------
    {
      name: '14. Server-side search locates historical tasks by Task ID and prompt keyword',
      fn: async () => {
        // Search target task from audit
        const searchById = listTasks({ search: '1rsc' });
        assert(searchById.length >= 1, 'Should find target task by partial ID');
        assert(searchById.some(t => t.id === 'TASK-1792291284995-1rsc'), 'Must include TASK-1792291284995-1rsc');

        // Search by prompt keyword
        const searchByPrompt = listTasks({ search: 'standlone html' });
        assert(searchByPrompt.length >= 1, 'Should find target task by prompt text');
        assert(searchByPrompt.some(t => t.id === 'TASK-1792291284995-1rsc'), 'Must locate task with matching prompt');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 15: Status and Workspace Filtering
    // -------------------------------------------------------------------------
    {
      name: '15. Status and workspace filters return bounded matching subsets',
      fn: async () => {
        const timedOutTasks = listTasks({ status: 'TIMED_OUT', limit: 10 });
        assert(timedOutTasks.length > 0, 'Should find TIMED_OUT tasks');
        assert(timedOutTasks.every(t => t.status === 'TIMED_OUT'), 'All returned tasks must have TIMED_OUT status');

        const test2Tasks = listTasks({ workspace: 'TEST2', limit: 10 });
        assert(test2Tasks.length > 0, 'Should find tasks under TEST2 workspace');
        assert(test2Tasks.every(t => t.workspace.includes('TEST2')), 'All returned tasks must match TEST2 workspace');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 16: Runtime Git Metadata Accuracy
    // -------------------------------------------------------------------------
    {
      name: '16. Runtime Git metadata matches deployed commit and reports server start time',
      fn: async () => {
        const commit = resolveGitCommit();
        assert(commit && commit.length >= 7, `Resolved commit should be at least 7 chars, got: ${commit}`);
        assert.notStrictEqual(commit, 'b2ce90f', 'Must NOT return obsolete hardcoded commit b2ce90f');
        assert.strictEqual(commit, 'e74c451', `Expected commit e74c451 from HEAD, got: ${commit}`);

        // Health endpoint check
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          headers: authHeaders
        });

        assert.strictEqual(res.statusCode, 200, 'Health endpoint should return 200');
        const data = JSON.parse(res.payload);
        assert.strictEqual(data.commitId, 'e74c451', `Health commitId should match e74c451, got: ${data.commitId}`);
        assert.strictEqual(data.buildId, '10.11.2-e74c451', `Build ID should be 10.11.2-e74c451, got: ${data.buildId}`);
        assert(data.serverStartTime, 'Health must include serverStartTime');
        assert(data.pid, 'Health must include runtime pid');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 17: Re-evaluate Historical Target Task TASK-1792291284995-1rsc
    // -------------------------------------------------------------------------
    {
      name: '17. Re-evaluate target task TASK-1792291284995-1rsc live via API to confirm RESUME_AVAILABLE',
      fn: async () => {
        // Query task detail endpoint
        const res = await app.inject({
          method: 'GET',
          url: '/api/tasks/TASK-1792291284995-1rsc',
          headers: authHeaders
        });

        assert.strictEqual(res.statusCode, 200, 'GET /api/tasks/:id should return 200');
        const data = JSON.parse(res.payload);
        assert.strictEqual(data.task.id, 'TASK-1792291284995-1rsc', 'Task ID matches');
        assert.strictEqual(data.task.status, 'TIMED_OUT', 'Status must remain TIMED_OUT (not mutated prematurely)');
        assert.strictEqual(data.task.resumeEligibility, 'RESUME_AVAILABLE', `Resume eligibility must reconcile to RESUME_AVAILABLE, got: ${data.task.resumeEligibility}`);
        assert.strictEqual(data.task.recommendedStrategy, 'RETRY_FROM_VALIDATED_PLAN', `Recommended strategy must be RETRY_FROM_VALIDATED_PLAN, got: ${data.task.recommendedStrategy}`);
      }
    }
  ];

  for (const tc of testCases) {
    try {
      await tc.fn();
      console.log(`  ✓ [PASS] ${tc.name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ [FAIL] ${tc.name}`);
      console.error(`     Error: ${err.message}`);
      if (err.stack) {
        const stackLines = err.stack.split('\n').slice(1, 4).join('\n');
        console.error(`     Stack: ${stackLines}`);
      }
      failed++;
    }
  }

  await app.close();

  console.log('---------------------------------------------------------------');
  console.log(`Total: ${testCases.length} | Passed: ${passed} | Failed: ${failed}`);
  console.log('===============================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test runner failure:', err);
  process.exit(1);
});
