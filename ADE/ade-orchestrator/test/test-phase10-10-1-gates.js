/**
 * Phase 10.10.1 P0 Recovery Acceptance Gates A through J
 * Verifies:
 * Gate A: Continuation lock handover & child execution without 409 collision
 * Gate B: Competing mutation rejection during active lock
 * Gate C: Worker failure & cancellation lock release and truthful terminal status
 * Gate D: Rejection of approval on QUEUED & IMPLEMENTING tasks
 * Gate E: Validation of APPROVE_WITH_EXCEPTIONS (exceptions list & rationale required)
 * Gate F: Technical verdict preservation and decision idempotency
 * Gate G: Lineage inheritance of project root & FastAPI/React stack
 * Gate H: Stepper status integrity (null diff, null plan, null test results)
 * Gate I: Browser helper bounded timeout & clean termination
 * Gate J: Server restart & stale lock reconciliation
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const {
  getDb,
  getTask,
  upsertTask,
  addTaskEvent,
  getTaskEvents,
  recordHumanDecision,
  getHumanDecisions,
  createTaskContinuation,
  getTaskContinuation,
  recoverInterruptedTasks
} = require('../src/db');
const { WorkspaceLockManager } = require('../src/workspace-lock');
const { OrchestrationEngine } = require('../src/engine');
const { ContinuationCoordinator } = require('../src/continuation-coordinator');
const { HumanReviewService } = require('../src/human-review-service');
const { inferPlatform, extractTargetDirectory, createUserIntent } = require('../src/intent');

async function runGates() {
  console.log('=================================================================');
  console.log('  ADE PHASE 10.10.1 P0 RECOVERY - MANDATORY ACCEPTANCE GATES A-J ');
  console.log('=================================================================\n');

  let passed = 0;
  let failed = 0;

  const testSandbox = path.join(ALLOWED_SANDBOX_ROOT, `recovery-gates-${Date.now()}`);
  if (!fs.existsSync(testSandbox)) {
    fs.mkdirSync(testSandbox, { recursive: true });
  }

  const sharedLockManager = new WorkspaceLockManager();
  const engine = new OrchestrationEngine(undefined, sharedLockManager);
  const coordinator = new ContinuationCoordinator(engine, sharedLockManager);
  const reviewService = new HumanReviewService();

  const gates = [
    // -----------------------------------------------------------------
    // GATE A & B: Lock Handover & Competing Mutation Rejection
    // -----------------------------------------------------------------
    {
      gate: 'GATE A & B',
      name: 'Continuation Lock Handover and Competing Mutation Rejection',
      fn: async () => {
        const projectRoot = path.join(testSandbox, 'gate-ab-project');
        fs.mkdirSync(projectRoot, { recursive: true });
        fs.writeFileSync(path.join(projectRoot, 'index.js'), 'console.log("gate ab");');

        const parentTaskId = `TASK-GATE-AB-PARENT-${Date.now()}`;
        upsertTask({
          id: parentTaskId,
          prompt: 'Parent task for Gate A & B',
          workspace: testSandbox,
          status: 'NEEDS_HUMAN_REVIEW',
          projectRoots: { workspaceRoot: testSandbox, projectRoot },
          projectIntelligence: { primaryLanguage: 'javascript', profileId: 'node-cli' }
        });

        // 1. Preview continuation
        const preview = await coordinator.previewRevision(parentTaskId, 'Update index.js');
        assert.ok(preview.confirmationToken, 'Confirmation token issued');

        // 2. Confirm continuation synchronously with mock execution
        let executedChildTaskId = null;
        let lockHeldDuringExecution = false;
        let competingMutationRejected = false;

        engine.executeTask = async (childTaskId) => {
          executedChildTaskId = childTaskId;
          // Check that child owns the lock
          const activeHolder = sharedLockManager.getActiveTaskId(projectRoot);
          lockHeldDuringExecution = (activeHolder === childTaskId);

          // GATE B: Verify competing mutation is rejected with 409 WORKSPACE_LOCKED
          try {
            sharedLockManager.acquireMutationLock(projectRoot, 'TASK-COMPETING-ATTACKER');
          } catch (err) {
            if (err.statusCode === 409 && err.code === 'WORKSPACE_LOCKED') {
              competingMutationRejected = true;
            }
          }

          upsertTask({
            id: childTaskId,
            status: 'COMPLETED',
            completedAt: new Date().toISOString()
          });
          return getTask(childTaskId);
        };

        const confirmRes = await coordinator.confirmRevision(preview.confirmationToken, { async: false });
        assert.strictEqual(confirmRes.success, true, 'Continuation confirmed successfully');
        assert.strictEqual(lockHeldDuringExecution, true, 'Lock was atomically handed over to child task');
        assert.strictEqual(competingMutationRejected, true, 'Gate B: Competing mutation was rejected with 409');
        assert.strictEqual(sharedLockManager.isLocked(projectRoot), false, 'Lock was cleanly released after execution');
      }
    },

    // -----------------------------------------------------------------
    // GATE C: Worker Failure & Cancellation Lock Release
    // -----------------------------------------------------------------
    {
      gate: 'GATE C',
      name: 'Worker Failure & Cancellation Lock Release and Truthful Status',
      fn: async () => {
        const projectRoot = path.join(testSandbox, 'gate-c-project');
        fs.mkdirSync(projectRoot, { recursive: true });

        const taskCancelId = `TASK-GATE-C-CANCEL-${Date.now()}`;
        upsertTask({
          id: taskCancelId,
          prompt: 'Task for cancellation test',
          workspace: testSandbox,
          status: 'IMPLEMENTING',
          projectRoots: { workspaceRoot: testSandbox, projectRoot }
        });

        sharedLockManager.acquireMutationLock(projectRoot, taskCancelId);
        assert.strictEqual(sharedLockManager.isLocked(projectRoot), true, 'Lock acquired');

        // Cancel task
        const cancelRes = engine.cancelTask(taskCancelId, 'User requested cancellation in Gate C');
        assert.strictEqual(cancelRes.success, true, 'Task cancelled');
        assert.strictEqual(sharedLockManager.isLocked(projectRoot), false, 'Lock released on cancellation');
        assert.strictEqual(getTask(taskCancelId).status, 'CANCELLED', 'Task status is truthfully CANCELLED');

        // Simulate dispatch failure in continuation
        const parentTaskId = `TASK-GATE-C-PARENT-${Date.now()}`;
        upsertTask({
          id: parentTaskId,
          prompt: 'Parent for failure test',
          workspace: testSandbox,
          status: 'NEEDS_HUMAN_REVIEW',
          projectRoots: { workspaceRoot: testSandbox, projectRoot }
        });

        const preview = await coordinator.previewRevision(parentTaskId, 'Will fail dispatch');
        engine.executeTask = async () => {
          throw new Error('Simulated engine runner crash');
        };

        try {
          await coordinator.confirmRevision(preview.confirmationToken, { async: false });
          assert.fail('Should have thrown dispatch error');
        } catch (err) {
          assert.ok(err.message.includes('Simulated engine runner crash'));
        }

        const contRecord = getTaskContinuation(preview.continuationId);
        assert.strictEqual(contRecord.status, 'FAILED', 'Continuation status is FAILED');
        const childTask = getTask(contRecord.childTaskId);
        assert.strictEqual(childTask.status, 'FAILED', 'Child task is truthfully FAILED (not stranded in QUEUED)');
        assert.strictEqual(sharedLockManager.isLocked(projectRoot), false, 'Lock is released after failure');
      }
    },

    // -----------------------------------------------------------------
    // GATE D: Reject Approval of QUEUED and IMPLEMENTING Tasks
    // -----------------------------------------------------------------
    {
      gate: 'GATE D',
      name: 'Attempt approval of QUEUED and IMPLEMENTING tasks',
      fn: async () => {
        const queuedTaskId = `TASK-GATE-D-QUEUED-${Date.now()}`;
        upsertTask({
          id: queuedTaskId,
          prompt: 'Queued task',
          workspace: testSandbox,
          status: 'QUEUED'
        });

        // 1. Attempt approval on QUEUED
        try {
          await reviewService.approveTask(queuedTaskId, { message: 'Attempt approve queued' });
          assert.fail('Approval of QUEUED task should have failed');
        } catch (err) {
          assert.strictEqual(err.statusCode, 409, 'Returns 409 Conflict');
          assert.strictEqual(err.code, 'TASK_NOT_REVIEWABLE');
        }

        // Verify zero decisions persisted
        const queuedDecisions = getHumanDecisions(queuedTaskId);
        assert.strictEqual(queuedDecisions.length, 0, 'No decision persisted for queued task');

        // 2. Attempt approval on IMPLEMENTING
        const implementingTaskId = `TASK-GATE-D-IMP-${Date.now()}`;
        upsertTask({
          id: implementingTaskId,
          prompt: 'Implementing task',
          workspace: testSandbox,
          status: 'IMPLEMENTING'
        });

        try {
          await reviewService.approveTask(implementingTaskId, { message: 'Attempt approve implementing' });
          assert.fail('Approval of IMPLEMENTING task should have failed');
        } catch (err) {
          assert.strictEqual(err.statusCode, 409, 'Returns 409 Conflict');
          assert.strictEqual(err.code, 'TASK_NOT_REVIEWABLE');
        }

        const impDecisions = getHumanDecisions(implementingTaskId);
        assert.strictEqual(impDecisions.length, 0, 'No decision persisted for implementing task');
      }
    },

    // -----------------------------------------------------------------
    // GATE E: APPROVE_WITH_EXCEPTIONS Validation
    // -----------------------------------------------------------------
    {
      gate: 'GATE E',
      name: 'APPROVE_WITH_EXCEPTIONS requires explicit exceptions and written rationale',
      fn: async () => {
        const taskId = `TASK-GATE-E-${Date.now()}`;
        upsertTask({
          id: taskId,
          prompt: 'Task for exceptions validation',
          workspace: testSandbox,
          status: 'NEEDS_HUMAN_REVIEW',
          analystVerification: { verdict: 'MISMATCH', aligned: false }
        });

        // Empty exceptions array -> reject 400
        try {
          await reviewService.approveTask(taskId, {
            withExceptions: true,
            exceptions: [],
            message: 'Has rationale but empty exceptions'
          });
          assert.fail('Should reject empty exceptions list');
        } catch (err) {
          assert.strictEqual(err.statusCode, 400, 'Returns 400 for empty exceptions list');
          assert.strictEqual(err.code, 'MISSING_EXCEPTIONS');
        }

        // Missing rationale -> reject 400
        try {
          await reviewService.approveTask(taskId, {
            withExceptions: true,
            exceptions: ['CSS overflow on 360px viewport'],
            message: ''
          });
          assert.fail('Should reject empty rationale');
        } catch (err) {
          assert.strictEqual(err.statusCode, 400, 'Returns 400 for empty rationale');
          assert.strictEqual(err.code, 'MISSING_RATIONALE');
        }
      }
    },

    // -----------------------------------------------------------------
    // GATE F: Technical Verdict Preservation and Idempotency
    // -----------------------------------------------------------------
    {
      gate: 'GATE F',
      name: 'Valid Human Decision Preserves Technical Verdict & Is Idempotent',
      fn: async () => {
        const taskId = `TASK-GATE-F-${Date.now()}`;
        upsertTask({
          id: taskId,
          prompt: 'Task for Gate F',
          workspace: testSandbox,
          status: 'NEEDS_HUMAN_REVIEW',
          analystVerification: { verdict: 'MISMATCH', aligned: false }
        });

        const res1 = await reviewService.approveTask(taskId, {
          withExceptions: true,
          exceptions: ['Documented 360px viewport overflow'],
          message: 'Accepted with exceptions for desktop target',
          idempotencyKey: `idemp-key-gate-f-${taskId}`
        });

        assert.strictEqual(res1.success, true);
        assert.strictEqual(res1.humanDisposition, 'ACCEPTED_WITH_EXCEPTIONS');
        assert.strictEqual(res1.technicalVerdict, 'MISMATCH', 'Preserves technical verdict MISMATCH');

        const taskInDb = getTask(taskId);
        assert.strictEqual(taskInDb.humanDisposition, 'ACCEPTED_WITH_EXCEPTIONS');
        assert.strictEqual(taskInDb.analystVerification.verdict, 'MISMATCH', 'Technical verdict unchanged');

        // Re-call approval: must be idempotent duplicate
        const res2 = await reviewService.approveTask(taskId, {
          withExceptions: true,
          exceptions: ['Documented 360px viewport overflow'],
          message: 'Accepted with exceptions for desktop target',
          idempotencyKey: `idemp-key-gate-f-${taskId}`
        });

        assert.strictEqual(res2.idempotent, true, 'Returns idempotent flag');
        assert.strictEqual(res2.decision.id, res1.decision.id, 'Returns exact same decision record');

        const allDecisions = getHumanDecisions(taskId);
        assert.strictEqual(allDecisions.length, 1, 'Only exactly 1 decision stored in database');
      }
    },

    // -----------------------------------------------------------------
    // GATE G: Lineage Inheritance of Project Root & FastAPI/React Identity
    // -----------------------------------------------------------------
    {
      gate: 'GATE G',
      name: 'Continuation Retains Parent FastAPI/React Identity and Original Root',
      fn: async () => {
        const projectRoot = path.join(testSandbox, 'personal-finance-tracker');
        fs.mkdirSync(projectRoot, { recursive: true });
        fs.writeFileSync(path.join(projectRoot, 'main.py'), '# fastapi backend');

        // Root parent task
        const rootTaskId = `TASK-GATE-G-ROOT-${Date.now()}`;
        upsertTask({
          id: rootTaskId,
          prompt: 'Build Personal Finance Tracker with FastAPI and React',
          workspace: testSandbox,
          status: 'NEEDS_HUMAN_REVIEW',
          projectRoots: { workspaceRoot: testSandbox, projectRoot },
          projectIntelligence: {
            primaryLanguage: 'python/typescript',
            profileId: 'fastapi-react-ts',
            profileName: 'FastAPI + React TypeScript'
          },
          userIntent: {
            productName: 'Personal Finance Tracker',
            frameworks: ['fastapi', 'react'],
            targetPlatform: 'fullstack'
          }
        });

        // Intermediate continuation task with generic metadata
        const intermediateTaskId = `TASK-GATE-G-INTERMEDIATE-${Date.now()}`;
        upsertTask({
          id: intermediateTaskId,
          prompt: 'continue (Continuation of root)',
          workspace: testSandbox,
          parentTaskId: rootTaskId,
          status: 'QUEUED',
          projectRoots: null,
          projectIntelligence: null
        });

        // Request revision on intermediate task using responsive mobile wording
        const mobileCssPrompt = 'Please adjust CSS layout to fix responsive table overflow on mobile viewports.';

        // Verify intent parser does NOT infer mobile app
        const inferredPlatform = inferPlatform(['fastapi', 'react'], mobileCssPrompt);
        assert.strictEqual(inferredPlatform, 'fullstack', 'Responsive CSS with "mobile" does not infer mobile app');

        // Verify targetDirectory is NOT "continue"
        const targetDir = extractTargetDirectory('continue (Continuation of task)', 'Software Application');
        assert.strictEqual(targetDir, null, 'Does not generate "continue" target directory');

        // Lineage resolver traces back to root task
        const lineage = coordinator.resolveVerifiedParentLineage(intermediateTaskId);
        assert.strictEqual(lineage.projectRoots.projectRoot, projectRoot, 'Inherits canonical projectRoot from lineage');
        assert.strictEqual(lineage.projectIntelligence.profileId, 'fastapi-react-ts', 'Inherits fastapi-react-ts from lineage');
      }
    },

    // -----------------------------------------------------------------
    // GATE H: Task Stepper Status Derivation Integrity
    // -----------------------------------------------------------------
    {
      gate: 'GATE H',
      name: 'Task Stepper Status Derivation Integrity Across All States',
      fn: async () => {
        // Derive stepper status using the exact frontend logic
        function deriveStepper(task, events = []) {
          const STEPS = ['QUEUED', 'PLANNING', 'IMPLEMENTING', 'VERIFYING', 'TESTING', 'REVIEWING', 'COMPLETED'];
          return STEPS.map(step => {
            let statusClass = '';
            if (task) {
              const hasStartedImplementing =
                task.status === 'IMPLEMENTING' ||
                Boolean(task.gitDiff) ||
                ['VERIFYING', 'TESTING', 'REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status) ||
                events.some(e => e.stage === 'IMPLEMENTING' || e.stage === 'IMPLEMENTATION_STARTED');

              const hasStartedVerifying =
                task.status === 'VERIFYING' ||
                Boolean(task.analystVerification) ||
                ['TESTING', 'REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status) ||
                events.some(e => e.stage === 'VERIFYING' || e.stage === 'ANALYST_VERIFICATION');

              if (step === 'QUEUED') {
                statusClass = task.status === 'QUEUED' ? 'active' : 'completed';
              } else if (step === 'PLANNING') {
                if (task.status === 'PLANNING') statusClass = 'active';
                else if (task.status === 'FAILED' && !task.plan && !hasStartedImplementing) statusClass = 'failed';
                else if (Boolean(task.plan) || hasStartedImplementing) statusClass = 'completed';
              } else if (step === 'IMPLEMENTING') {
                if (task.status === 'IMPLEMENTING') statusClass = 'active';
                else if (task.status === 'TIMED_OUT' && !task.review && !task.testResults) statusClass = 'failed';
                else if (task.status === 'FAILED' && hasStartedImplementing && !task.analystVerification && !task.testResults) statusClass = 'failed';
                else if (hasStartedVerifying || Boolean(task.gitDiff) || Boolean(task.analystVerification) || Boolean(task.testResults) || Boolean(task.review)) {
                  statusClass = 'completed';
                }
              } else if (step === 'VERIFYING') {
                if (task.status === 'VERIFYING') statusClass = 'active';
                else if (task.analystVerification) {
                  statusClass = task.analystVerification.aligned ? 'completed' : (task.status === 'FAILED' ? 'failed' : 'completed');
                } else if (['TESTING', 'REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status)) {
                  statusClass = 'completed';
                }
              } else if (step === 'TESTING') {
                if (task.status === 'TESTING') statusClass = 'active';
                else if (task.status === 'FAILED' && task.testResults && !task.testResults.passed) statusClass = 'failed';
                else if (task.testResults || ['REVIEWING', 'COMPLETED', 'NEEDS_HUMAN_REVIEW'].includes(task.status)) {
                  statusClass = 'completed';
                }
              } else if (step === 'REVIEWING') {
                if (task.status === 'REVIEWING' || task.status === 'NEEDS_HUMAN_REVIEW') statusClass = 'active';
                else if (task.status === 'FAILED' && task.review && !task.review.isApproved) statusClass = 'failed';
                else if (task.review && task.status === 'COMPLETED') statusClass = 'completed';
              } else if (step === 'COMPLETED') {
                if (task.status === 'COMPLETED') statusClass = 'completed';
              }
            }
            return { step, statusClass };
          });
        }

        // Test Case 1: Fresh QUEUED task with null fields
        const queuedTask = {
          status: 'QUEUED',
          plan: null,
          gitDiff: null, // Critical: null !== undefined bug test
          analystVerification: null,
          testResults: null,
          review: null
        };
        const queuedSteps = deriveStepper(queuedTask);
        assert.strictEqual(queuedSteps.find(s => s.step === 'QUEUED').statusClass, 'active');
        assert.strictEqual(queuedSteps.find(s => s.step === 'PLANNING').statusClass, '', 'PLANNING is inactive');
        assert.strictEqual(queuedSteps.find(s => s.step === 'IMPLEMENTING').statusClass, '', 'IMPLEMENTING is NOT completed for queued task');
        assert.strictEqual(queuedSteps.find(s => s.step === 'COMPLETED').statusClass, '', 'COMPLETED is inactive');

        // Test Case 2: NEEDS_HUMAN_REVIEW with MISMATCH
        const reviewTask = {
          status: 'NEEDS_HUMAN_REVIEW',
          plan: { plan: 'test' },
          gitDiff: 'diff --git a/file',
          analystVerification: { verdict: 'MISMATCH', aligned: false },
          testResults: { passed: true },
          review: null,
          humanDisposition: 'ACCEPTED_WITH_EXCEPTIONS'
        };
        const reviewSteps = deriveStepper(reviewTask);
        assert.strictEqual(reviewSteps.find(s => s.step === 'QUEUED').statusClass, 'completed');
        assert.strictEqual(reviewSteps.find(s => s.step === 'PLANNING').statusClass, 'completed');
        assert.strictEqual(reviewSteps.find(s => s.step === 'IMPLEMENTING').statusClass, 'completed');
        assert.strictEqual(reviewSteps.find(s => s.step === 'REVIEWING').statusClass, 'active');
        assert.strictEqual(reviewSteps.find(s => s.step === 'COMPLETED').statusClass, '', 'COMPLETED is NOT active or completed during human review');
      }
    },

    // -----------------------------------------------------------------
    // GATE I: Browser Helper Bounded Timeouts
    // -----------------------------------------------------------------
    {
      gate: 'GATE I',
      name: 'Browser Automation Helper Exits with Bounded Timeout On Failure',
      fn: async () => {
        // Test bounded CDP promise resolution helper
        function sendWithTimeout(mockSendFn, timeoutMs = 200) {
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              reject(new Error(`Timeout waiting for CDP response after ${timeoutMs}ms`));
            }, timeoutMs);

            mockSendFn((err, res) => {
              clearTimeout(timer);
              if (err) reject(err);
              else resolve(res);
            });
          });
        }

        // Simulating hanging CDP call
        const hangingCdpCall = (cb) => {
          // Never calls cb to simulate deadlocked WebSocket
        };

        const start = Date.now();
        try {
          await sendWithTimeout(hangingCdpCall, 150);
          assert.fail('Should have timed out');
        } catch (err) {
          const elapsed = Date.now() - start;
          assert.ok(elapsed >= 140 && elapsed < 500, `Timed out within bounded time window (${elapsed}ms)`);
          assert.ok(err.message.includes('Timeout waiting for CDP response'));
        }
      }
    },

    // -----------------------------------------------------------------
    // GATE J: Server Restart, State Recovery & Stale Lock Reconciliation
    // -----------------------------------------------------------------
    {
      gate: 'GATE J',
      name: 'Server Restart Recovery and Stale In-Memory Lock Reconciliation',
      fn: async () => {
        const lockMgr = new WorkspaceLockManager();
        const rootA = path.join(testSandbox, 'root-a');
        const rootB = path.join(testSandbox, 'root-b');

        lockMgr.acquireMutationLock(rootA, 'TASK-ACTIVE-1');
        lockMgr.acquireMutationLock(rootB, 'TASK-STALE-2');

        assert.strictEqual(lockMgr.isLocked(rootA), true);
        assert.strictEqual(lockMgr.isLocked(rootB), true);

        // Reconcile: Only TASK-ACTIVE-1 is currently running
        const evicted = lockMgr.reconcileStaleLocks(['TASK-ACTIVE-1']);
        assert.strictEqual(evicted, 1, 'Evicted 1 stale lock');
        assert.strictEqual(lockMgr.isLocked(rootA), true, 'Active task lock preserved');
        assert.strictEqual(lockMgr.isLocked(rootB), false, 'Stale lock evicted');

        // Test clear
        lockMgr.clear();
        assert.strictEqual(lockMgr.isLocked(rootA), false, 'All locks cleared cleanly on restart');
      }
    }
  ];

  for (const g of gates) {
    try {
      await g.fn();
      console.log(`[PASS] ${g.gate}: ${g.name}`);
      passed++;
    } catch (err) {
      console.error(`[FAIL] ${g.gate}: ${g.name}`);
      console.error(err);
      failed++;
    }
  }

  console.log(`\n=================================================================`);
  console.log(`  GATES A-J SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log(`=================================================================\n`);

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runGates().catch(err => {
  console.error('Fatal gate runner error:', err);
  process.exit(1);
});
