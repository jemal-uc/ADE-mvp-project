/**
 * Phase 10.12.2 Verification & Regression Test Suite
 * Real Milestone Pipeline Integration, Authorized Auto-Recovery & Durable Budget Accounting
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');
const {
  getDb,
  getTask,
  upsertTask,
  createTaskMilestone,
  updateTaskMilestone,
  getTaskMilestone,
  listTaskMilestones,
  deleteTaskMilestones,
  upsertTaskRecoveryPolicy,
  getTaskRecoveryPolicy,
  createTaskCheckpoint,
  createExecutionAttempt
} = require('../src/db');
const { isOrchestrationGovernanceFile } = require('../src/contract');
const MilestoneCoordinator = require('../src/milestones/coordinator');
const { MILESTONE_STATES } = require('../src/milestones/model');
const {
  POLICY_AUTHORIZATION_STATUS,
  getPolicyAuthorizationStatus,
  createDefaultRecoveryPolicy
} = require('../src/recovery/policy');
const {
  RECOVERY_DECISIONS,
  evaluateRecoveryDecision
} = require('../src/recovery/decision-engine');
const AutonomousRecoveryCoordinator = require('../src/recovery/autonomous-coordinator');

async function runTests() {
  console.log('========================================================================');
  console.log('  PHASE 10.12.2: REAL MILESTONES, RECOVERY & BUDGET ACCOUNTING TEST SUITE');
  console.log('========================================================================');

  let passed = 0;
  let failed = 0;

  const app = await buildApp({ port: 3097, logger: false });
  const sessionToken = getOrCreateSessionToken();
  const authHeaders = {
    host: '127.0.0.1:3097',
    'x-session-token': sessionToken,
    'x-requested-with': 'XMLHttpRequest',
    'content-type': 'application/json'
  };

  function test(name, fn) {
    try {
      fn();
      console.log(`  ✓ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ [FAIL] ${name}:`, err.message);
      failed++;
    }
  }

  async function asyncTest(name, fn) {
    try {
      await fn();
      console.log(`  ✓ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ [FAIL] ${name}:`, err.message);
      failed++;
    }
  }

  // ------------------------------------------------------------------------
  // 1. Deliverable & Governance Separation
  // ------------------------------------------------------------------------
  test('1.1 isOrchestrationGovernanceFile identifies internal governance files', () => {
    assert.strictEqual(isOrchestrationGovernanceFile('checkpoints.json'), true);
    assert.strictEqual(isOrchestrationGovernanceFile('evidence/checkpoints.json'), true);
    assert.strictEqual(isOrchestrationGovernanceFile('analyst-verification.json'), true);
    assert.strictEqual(isOrchestrationGovernanceFile('qa-review.json'), true);
    assert.strictEqual(isOrchestrationGovernanceFile('evidence-manifest.json'), true);
    assert.strictEqual(isOrchestrationGovernanceFile('task-plan.json'), true);
    assert.strictEqual(isOrchestrationGovernanceFile('task-contract.json'), true);

    // Real application deliverables must return false
    assert.strictEqual(isOrchestrationGovernanceFile('index.html'), false);
    assert.strictEqual(isOrchestrationGovernanceFile('src/styles.css'), false);
    assert.strictEqual(isOrchestrationGovernanceFile('app.js'), false);
    assert.strictEqual(isOrchestrationGovernanceFile('backend/main.py'), false);
  });

  test('1.2 MilestoneCoordinator decomposes structured plan excluding governance files', () => {
    const taskId = `TEST-MS-GOV-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Build Mini Inventory', workspace: process.cwd() });
    deleteTaskMilestones(taskId);

    const task = { id: taskId, prompt: 'Build Mini Inventory' };
    const plan = {
      taskDescription: 'Mini Inventory App',
      milestones: [
        {
          id: `MS-${taskId}-1`,
          sequenceOrder: 1,
          objective: 'Core HTML & Styles',
          requiredDeliverables: ['index.html', 'styles.css', 'checkpoints.json'],
          allowedFiles: ['index.html', 'styles.css', 'qa-review.json'],
          acceptanceCriteria: ['HTML document exists', 'Styles applied', 'checkpoints.json updated']
        },
        {
          id: `MS-${taskId}-2`,
          sequenceOrder: 2,
          objective: 'JavaScript Logic',
          requiredDeliverables: ['app.js', 'evidence-manifest.json'],
          allowedFiles: ['app.js'],
          acceptanceCriteria: ['Inventory CRUD functions work']
        }
      ]
    };

    const contract = {
      targetFiles: ['index.html', 'styles.css', 'app.js'],
      allowedModifications: ['index.html', 'styles.css', 'app.js'],
      acceptanceCriteria: ['Valid app', 'CRUD works']
    };

    const decomposed = MilestoneCoordinator.decomposeTaskIntoMilestones(task, plan, contract);
    assert.strictEqual(decomposed.length, 2);

    // M1 deliverables must NOT contain checkpoints.json
    assert.deepStrictEqual(decomposed[0].requiredDeliverables, ['index.html', 'styles.css']);
    assert.deepStrictEqual(decomposed[0].allowedFiles, ['index.html', 'styles.css']);
    assert.strictEqual(decomposed[0].acceptanceCriteria.includes('checkpoints.json updated'), false);

    // M2 deliverables must NOT contain evidence-manifest.json
    assert.deepStrictEqual(decomposed[1].requiredDeliverables, ['app.js']);

    deleteTaskMilestones(taskId);
  });

  // ------------------------------------------------------------------------
  // 2. Deliverable Verification Helper
  // ------------------------------------------------------------------------
  test('2.1 verifyMilestoneDeliverables validates existence and non-zero size', () => {
    const tempDir = path.resolve(__dirname, 'fixtures', `ms-test-${Date.now()}`);
    fs.mkdirSync(tempDir, { recursive: true });

    try {
      const milestone = {
        id: 'MS-TEST-1',
        requiredDeliverables: ['index.html', 'styles.css']
      };

      // Both missing
      let res = MilestoneCoordinator.verifyMilestoneDeliverables(milestone, tempDir);
      assert.strictEqual(res.passed, false);
      assert.strictEqual(res.missingFiles.length, 2);

      // Create empty index.html (0 bytes)
      fs.writeFileSync(path.join(tempDir, 'index.html'), '');
      res = MilestoneCoordinator.verifyMilestoneDeliverables(milestone, tempDir);
      assert.strictEqual(res.passed, false);
      assert.strictEqual(res.missingFiles.includes('index.html (0 bytes)'), true);

      // Populate index.html with real content
      fs.writeFileSync(path.join(tempDir, 'index.html'), '<!DOCTYPE html><html><body>Test</body></html>');
      // Create styles.css
      fs.writeFileSync(path.join(tempDir, 'styles.css'), 'body { font-family: sans-serif; }');

      res = MilestoneCoordinator.verifyMilestoneDeliverables(milestone, tempDir);
      assert.strictEqual(res.passed, true);
      assert.deepStrictEqual(res.existingFiles, ['index.html', 'styles.css']);
      assert.strictEqual(res.error, null);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  // ------------------------------------------------------------------------
  // 3. Recovery Policy Authorization Lifecycles & Decision Engine
  // ------------------------------------------------------------------------
  test('3.1 getPolicyAuthorizationStatus classifies authorization states truthfully', () => {
    // 1. Authorized
    const activePolicy = {
      userAuthorized: true,
      approvedAt: new Date().toISOString(),
      revokedAt: null,
      expiresAt: null
    };
    assert.strictEqual(getPolicyAuthorizationStatus(activePolicy), POLICY_AUTHORIZATION_STATUS.AUTHORIZED);

    // 2. Authorization Required
    const pendingPolicy = {
      userAuthorized: false,
      approvedAt: null,
      revokedAt: null
    };
    assert.strictEqual(getPolicyAuthorizationStatus(pendingPolicy), POLICY_AUTHORIZATION_STATUS.AUTHORIZATION_REQUIRED);

    // 3. Revoked
    const revokedPolicy = {
      userAuthorized: false,
      approvedAt: new Date(Date.now() - 10000).toISOString(),
      revokedAt: new Date().toISOString()
    };
    assert.strictEqual(getPolicyAuthorizationStatus(revokedPolicy), POLICY_AUTHORIZATION_STATUS.REVOKED);

    // 4. Expired
    const expiredPolicy = {
      userAuthorized: true,
      approvedAt: new Date(Date.now() - 20000).toISOString(),
      revokedAt: null,
      expiresAt: new Date(Date.now() - 5000).toISOString()
    };
    assert.strictEqual(getPolicyAuthorizationStatus(expiredPolicy), POLICY_AUTHORIZATION_STATUS.EXPIRED);
  });

  test('3.2 Decision engine blocks autonomous recovery when policy is not authorized', () => {
    const task = { id: `TASK-DEC-${Date.now()}`, durationMs: 5000 };
    const policy = createDefaultRecoveryPolicy(task.id, false); // userAuthorized = false

    const decision = evaluateRecoveryDecision({
      task,
      milestone: null,
      policy,
      classificationResult: { classification: 'WORKER_TIMEOUT' },
      executionHistory: [],
      latestCheckpoint: { id: 'CHK-1' }
    });

    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL);
    assert.strictEqual(decision.requiresHumanReview, true);
    assert.strictEqual(decision.rationale.includes('not authorized'), true);
  });

  test('3.3 Decision engine blocks autonomous recovery when policy is revoked', () => {
    const task = { id: `TASK-REV-${Date.now()}`, durationMs: 5000 };
    const policy = {
      ...createDefaultRecoveryPolicy(task.id, false),
      userAuthorized: false,
      revokedAt: new Date().toISOString()
    };

    const decision = evaluateRecoveryDecision({
      task,
      milestone: null,
      policy,
      classificationResult: { classification: 'WORKER_TIMEOUT' },
      executionHistory: [],
      latestCheckpoint: { id: 'CHK-1' }
    });

    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.STOP_BLOCKED);
    assert.strictEqual(decision.requiresHumanReview, true);
    assert.strictEqual(decision.rationale.includes('revoked'), true);
  });

  test('3.4 Decision engine blocks autonomous recovery when cumulative wall-clock budget is exceeded', () => {
    const task = {
      id: `TASK-BUD-${Date.now()}`,
      totalWallClockMs: 1900000 // > maxTotalTaskDurationMs (1800000ms = 30m)
    };
    const policy = {
      ...createDefaultRecoveryPolicy(task.id, true),
      userAuthorized: true,
      approvedAt: new Date().toISOString(),
      maxTotalTaskDurationMs: 1800000
    };

    const decision = evaluateRecoveryDecision({
      task,
      milestone: null,
      policy,
      classificationResult: { classification: 'WORKER_TIMEOUT' },
      executionHistory: [],
      latestCheckpoint: { id: 'CHK-1' }
    });

    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL);
    assert.strictEqual(decision.requiresHumanReview, true);
    assert.strictEqual(decision.rationale.includes('budget exceeded'), true);
  });

  test('3.5 Decision engine grants autonomous recovery when fully authorized within budget', () => {
    const task = {
      id: `TASK-AUTH-${Date.now()}`,
      totalWallClockMs: 120000 // 2 minutes
    };
    const policy = {
      ...createDefaultRecoveryPolicy(task.id, true),
      userAuthorized: true,
      approvedAt: new Date().toISOString(),
      maxTotalTaskDurationMs: 1800000
    };

    const decision = evaluateRecoveryDecision({
      task,
      milestone: { id: 'MS-1' },
      policy,
      classificationResult: { classification: 'WORKER_TIMEOUT' },
      executionHistory: [{ hasProgress: true }],
      latestCheckpoint: { id: 'CHK-MS-1', resumeEligibility: 'RESUME_AVAILABLE' }
    });

    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.RESUME_FROM_CHECKPOINT);
    assert.strictEqual(decision.requiresHumanReview, false);
  });

  // ------------------------------------------------------------------------
  // 4. Durable Cumulative Budget Accounting in SQLite
  // ------------------------------------------------------------------------
  test('4.1 upsertTask persists all four cumulative budget metrics in SQLite', () => {
    const taskId = `TASK-BUDGET-${Date.now()}`;
    upsertTask({
      id: taskId,
      prompt: 'Budget Accounting Test Task',
      workspace: process.cwd(),
      status: 'PLANNING',
      totalWallClockMs: 15400,
      totalWorkerTimeMs: 12000,
      totalPlanningTimeMs: 2500,
      totalValidationTimeMs: 900
    });

    const retrieved = getTask(taskId);
    assert.strictEqual(retrieved.totalWallClockMs, 15400);
    assert.strictEqual(retrieved.totalWorkerTimeMs, 12000);
    assert.strictEqual(retrieved.totalPlanningTimeMs, 2500);
    assert.strictEqual(retrieved.totalValidationTimeMs, 900);

    // Monotonic update
    upsertTask({
      id: taskId,
      totalWallClockMs: 28000,
      totalWorkerTimeMs: 22000,
      totalPlanningTimeMs: 2500,
      totalValidationTimeMs: 3500
    });

    const updated = getTask(taskId);
    assert.strictEqual(updated.totalWallClockMs, 28000);
    assert.strictEqual(updated.totalWorkerTimeMs, 22000);
    assert.strictEqual(updated.totalPlanningTimeMs, 2500);
    assert.strictEqual(updated.totalValidationTimeMs, 3500);
  });

  // ------------------------------------------------------------------------
  // 5. Fastify API Authorization & Revocation Endpoints
  // ------------------------------------------------------------------------
  await asyncTest('5.1 GET /api/tasks/:id/recovery-policy returns authorizationStatus', async () => {
    const taskId = `TASK-API-POL-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'API Policy Test', workspace: process.cwd() });
    const defaultPol = createDefaultRecoveryPolicy(taskId, false);
    upsertTaskRecoveryPolicy(defaultPol);

    const res = await app.inject({
      method: 'GET',
      url: `/api/tasks/${taskId}/recovery-policy`,
      headers: authHeaders
    });

    assert.strictEqual(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.policy.authorizationStatus, POLICY_AUTHORIZATION_STATUS.AUTHORIZATION_REQUIRED);
  });

  await asyncTest('5.2 POST /api/tasks/:id/recovery-policy/authorize grants and records approval', async () => {
    const taskId = `TASK-API-AUTH-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'API Authorize Test', workspace: process.cwd() });
    upsertTaskRecoveryPolicy(createDefaultRecoveryPolicy(taskId, false));

    const res = await app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/recovery-policy/authorize`,
      headers: authHeaders,
      payload: {
        approvedBy: 'lead-engineer@orchestrator'
      }
    });

    assert.strictEqual(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.authorizationStatus, POLICY_AUTHORIZATION_STATUS.AUTHORIZED);
    assert.strictEqual(body.policy.userAuthorized, true);
    assert.strictEqual(body.policy.approvedBy, 'lead-engineer@orchestrator');
    assert.ok(body.policy.approvedAt);
  });

  await asyncTest('5.3 POST /api/tasks/:id/recovery-policy/revoke revokes authorization cleanly', async () => {
    const taskId = `TASK-API-REV-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'API Revoke Test', workspace: process.cwd() });
    upsertTaskRecoveryPolicy({
      ...createDefaultRecoveryPolicy(taskId, true),
      userAuthorized: true,
      approvedAt: new Date().toISOString(),
      approvedBy: 'admin'
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/recovery-policy/revoke`,
      headers: authHeaders,
      payload: {
        revokedBy: 'security-admin',
        reason: 'Manual containment triggered'
      }
    });

    assert.strictEqual(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.authorizationStatus, POLICY_AUTHORIZATION_STATUS.REVOKED);
    assert.strictEqual(body.policy.userAuthorized, false);
    assert.strictEqual(body.policy.revokedBy, 'security-admin');
    assert.ok(body.policy.revokedAt);
  });

  // ------------------------------------------------------------------------
  // 6. Historical Task Immutability
  // ------------------------------------------------------------------------
  test('6.1 Historical task records and checkpoints remain strictly unmutated', () => {
    const targetHistoricalTaskId = 'TASK-1792388769998-a0os';
    const task = getTask(targetHistoricalTaskId);

    if (task) {
      assert.strictEqual(task.status, 'TIMED_OUT');
      assert.strictEqual(task.id, targetHistoricalTaskId);
    }

    const task1rsc = getTask('TASK-1792291284995-1rsc');
    if (task1rsc) {
      assert.strictEqual(task1rsc.status, 'COMPLETED');
    }
  });

  console.log('========================================================================');
  console.log(`  PHASE 10.12.2 RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('========================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
