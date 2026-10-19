/**
 * Phase 10.12 Acceptance & Regression Test Suite
 * Autonomous Milestone Orchestration, Bounded Self-Recovery & Evidence-Driven Execution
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
  createExecutionAttempt,
  insertValidationRun
} = require('../src/db');
const {
  MILESTONE_STATES,
  canTransitionMilestone,
  validateMilestone,
  createMilestoneDefinition
} = require('../src/milestones/model');
const MilestoneCoordinator = require('../src/milestones/coordinator');
const {
  FAILURE_CLASSIFICATIONS,
  classifyFailure
} = require('../src/recovery/classifier');
const {
  STRICTLY_PROHIBITED_AUTO_RECOVERIES,
  DEFAULT_PERMITTED_CLASSIFICATIONS,
  validateRecoveryPolicy,
  createDefaultRecoveryPolicy
} = require('../src/recovery/policy');
const {
  RECOVERY_DECISIONS,
  evaluateRecoveryDecision
} = require('../src/recovery/decision-engine');
const AutonomousRecoveryCoordinator = require('../src/recovery/autonomous-coordinator');
const { CompletionGateEvaluator } = require('../src/completion-gate');

async function runTests() {
  console.log('========================================================================');
  console.log('  PHASE 10.12: AUTONOMOUS MILESTONES & BOUNDED SELF-RECOVERY TEST SUITE');
  console.log('========================================================================');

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

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ ${name}`);
      console.error(err);
      failed++;
    }
  }

  // -------------------------------------------------------------------------
  // 1. Milestone Model & State Machine
  // -------------------------------------------------------------------------
  await test('1.1 Milestone state transitions allow valid progressions', () => {
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.PENDING, MILESTONE_STATES.READY), true);
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.READY, MILESTONE_STATES.RUNNING), true);
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.RUNNING, MILESTONE_STATES.VERIFYING), true);
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.VERIFYING, MILESTONE_STATES.PASSED), true);
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.VERIFYING, MILESTONE_STATES.FAILED), true);
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.FAILED, MILESTONE_STATES.READY), true);
  });

  await test('1.2 Milestone state transitions reject invalid skipping', () => {
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.PENDING, MILESTONE_STATES.PASSED), false);
    assert.strictEqual(canTransitionMilestone(MILESTONE_STATES.RUNNING, MILESTONE_STATES.PASSED), false);
  });

  await test('1.3 Milestone validation enforces required fields and invariants', () => {
    const invalid = validateMilestone({ taskId: 'T1' }); // missing objective
    assert.strictEqual(invalid.valid, false);
    assert.ok(invalid.errors.some(e => e.includes('objective')));

    const valid = validateMilestone({
      taskId: 'T1',
      objective: 'Build header component',
      sequenceOrder: 1
    });
    assert.strictEqual(valid.valid, true);
  });

  // -------------------------------------------------------------------------
  // 2. SQLite Milestone Persistence & Queries
  // -------------------------------------------------------------------------
  const testTaskId = `TASK-TEST-${Date.now()}`;
  await test('2.1 Milestone CRUD operations in SQLite', () => {
    upsertTask({ id: testTaskId, prompt: 'Build multi-stage app', status: 'QUEUED' });

    const m1 = createTaskMilestone({
      taskId: testTaskId,
      sequenceOrder: 1,
      objective: 'Initialize structure',
      requiredDeliverables: ['index.html'],
      allowedFiles: ['index.html'],
      acceptanceCriteria: ['Must have valid DOCTYPE']
    });
    assert.ok(m1.id.startsWith('MS-'));
    assert.strictEqual(m1.status, 'PENDING');
    assert.strictEqual(m1.objective, 'Initialize structure');

    const updated = updateTaskMilestone(m1.id, {
      status: MILESTONE_STATES.READY,
      startedAt: new Date().toISOString()
    });
    assert.strictEqual(updated.status, 'READY');
    assert.ok(updated.startedAt);

    const fetched = getTaskMilestone(m1.id);
    assert.strictEqual(fetched.id, m1.id);

    const list = listTaskMilestones(testTaskId);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].id, m1.id);
  });

  // -------------------------------------------------------------------------
  // 3. Autonomous Recovery Policy Persistence & Constraints
  // -------------------------------------------------------------------------
  await test('3.1 Autonomous Recovery Policy persistence & defaults', () => {
    const policy = upsertTaskRecoveryPolicy({
      taskId: testTaskId,
      enabled: true,
      maxRecoveryAttempts: 3,
      userAuthorized: true
    });
    assert.strictEqual(policy.taskId, testTaskId);
    assert.strictEqual(policy.enabled, true);
    assert.strictEqual(policy.userAuthorized, true);
    assert.strictEqual(policy.maxRecoveryAttempts, 3);
    assert.ok(policy.approvedAt);

    const retrieved = getTaskRecoveryPolicy(testTaskId);
    assert.strictEqual(retrieved.id, policy.id);
    assert.strictEqual(retrieved.enabled, true);
  });

  await test('3.2 Recovery policy rejects strictly prohibited classifications from auto-recovery', () => {
    const invalidPolicy = {
      taskId: testTaskId,
      permittedClassifications: [FAILURE_CLASSIFICATIONS.SCOPE_VIOLATION]
    };
    const validation = validateRecoveryPolicy(invalidPolicy);
    assert.strictEqual(validation.valid, false);
    assert.ok(validation.errors.some(e => e.includes('Security violation')));
  });

  // -------------------------------------------------------------------------
  // 4. Failure Classification Engine (14 Classifications)
  // -------------------------------------------------------------------------
  await test('4.1 Classifies USER_CANCELED explicitly', () => {
    const res = classifyFailure({ code: 'USER_ABORT' });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.USER_CANCELED);
    assert.strictEqual(res.recoverable, false);
  });

  await test('4.2 Classifies WORKSPACE_LOCKED', () => {
    const res = classifyFailure({ code: 'WORKSPACE_LOCKED' });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.WORKSPACE_LOCKED);
    assert.strictEqual(res.recoverable, true);
  });

  await test('4.3 Classifies SCOPE_VIOLATION strictly', () => {
    const res = classifyFailure({ code: 'SCOPE_VIOLATION' });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.SCOPE_VIOLATION);
    assert.strictEqual(res.recoverable, false);
  });

  await test('4.4 Classifies CHECKPOINT_CONFLICT', () => {
    const res = classifyFailure({ code: 'RESUME_TOKEN_ALREADY_USED' });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.CHECKPOINT_CONFLICT);
    assert.strictEqual(res.recoverable, false);
  });

  await test('4.5 Classifies STARTUP_INACTIVITY_TIMEOUT', () => {
    const res = classifyFailure({ watchdogTrigger: 'STARTUP_INACTIVITY_TIMEOUT' });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.STARTUP_INACTIVITY_TIMEOUT);
    assert.strictEqual(res.recoverable, true);
  });

  await test('4.6 Classifies HARD_DEADLINE_TIMEOUT', () => {
    const res = classifyFailure({ watchdogTrigger: 'HARD_DEADLINE_TIMEOUT' });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.HARD_DEADLINE_TIMEOUT);
    assert.strictEqual(res.recoverable, true);
  });

  await test('4.7 Classifies WORKER_TIMEOUT', () => {
    const res = classifyFailure({ workerResult: { timedOut: true } });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT);
    assert.strictEqual(res.recoverable, true);
  });

  await test('4.8 Classifies PROVIDER_UNAVAILABLE', () => {
    const res = classifyFailure({ code: 'ENOENT', error: new Error('spawn codex ENOENT') });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.PROVIDER_UNAVAILABLE);
    assert.strictEqual(res.recoverable, false);
  });

  await test('4.9 Classifies PROVIDER_AUTH_REQUIRED', () => {
    const res = classifyFailure({ error: new Error('401 Unauthorized API key expired') });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.PROVIDER_AUTH_REQUIRED);
    assert.strictEqual(res.recoverable, false);
  });

  await test('4.10 Classifies PROVIDER_RATE_LIMITED', () => {
    const res = classifyFailure({ error: new Error('429 Too Many Requests: rate limit exceeded') });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.PROVIDER_RATE_LIMITED);
    assert.strictEqual(res.recoverable, true);
  });

  await test('4.11 Classifies TEST_ENVIRONMENT_ERROR vs IMPLEMENTATION_DEFECT', () => {
    const envErr = classifyFailure({
      stage: 'VALIDATING',
      validationResult: { exitCode: 1, output: 'npm ERR! enoent ENOENT: no such file or directory, open package.json' }
    });
    assert.strictEqual(envErr.classification, FAILURE_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR);

    const codeErr = classifyFailure({
      stage: 'VALIDATING',
      validationResult: { exitCode: 1, output: 'AssertionError: expected 2 to equal 3' }
    });
    assert.strictEqual(codeErr.classification, FAILURE_CLASSIFICATIONS.IMPLEMENTATION_DEFECT);
  });

  await test('4.12 Classifies PROCESS_CRASH', () => {
    const res = classifyFailure({ exitCode: 139, stderr: 'Segmentation fault (core dumped)' });
    assert.strictEqual(res.classification, FAILURE_CLASSIFICATIONS.PROCESS_CRASH);
    assert.strictEqual(res.recoverable, true);
  });

  // -------------------------------------------------------------------------
  // 5. Recovery Decision Engine Governance & Invariants
  // -------------------------------------------------------------------------
  await test('5.1 Security Containment: SCOPE_VIOLATION forces human review', () => {
    const decision = evaluateRecoveryDecision({
      task: { id: 'T1', recoveryAttemptsCount: 0 },
      policy: { enabled: true, userAuthorized: true, permittedClassifications: DEFAULT_PERMITTED_CLASSIFICATIONS },
      classificationResult: { classification: FAILURE_CLASSIFICATIONS.SCOPE_VIOLATION }
    });
    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL);
    assert.strictEqual(decision.requiresHumanReview, true);
  });

  await test('5.2 Circuit Breaker: 2 identical failures with 0 progress trips circuit breaker', () => {
    const decision = evaluateRecoveryDecision({
      task: { id: 'T1', recoveryAttemptsCount: 1 },
      policy: { enabled: true, userAuthorized: true, permittedClassifications: [FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT] },
      classificationResult: { classification: FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT },
      executionHistory: [
        { classification: FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT, hasProgress: false },
        { classification: FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT, hasProgress: false }
      ]
    });
    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL);
    assert.ok(decision.rationale.includes('Circuit Breaker Tripped'));
  });

  await test('5.3 Tripartite Budget: Max attempts reached forces human review', () => {
    const decision = evaluateRecoveryDecision({
      task: { id: 'T1', recoveryAttemptsCount: 3 },
      policy: { enabled: true, userAuthorized: true, maxRecoveryAttempts: 3, permittedClassifications: [FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT] },
      classificationResult: { classification: FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT }
    });
    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL);
    assert.ok(decision.rationale.includes('Maximum autonomous recovery attempts'));
  });

  await test('5.4 Authorized worker timeout selects checkpoint resume when checkpoint exists', () => {
    const decision = evaluateRecoveryDecision({
      task: { id: 'T1', recoveryAttemptsCount: 0 },
      policy: { enabled: true, userAuthorized: true, maxRecoveryAttempts: 3, permittedClassifications: [FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT] },
      classificationResult: { classification: FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT },
      latestCheckpoint: { id: 'CHK-123', resumeEligibility: 'RESUME_AVAILABLE' }
    });
    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.RESUME_FROM_CHECKPOINT);
    assert.strictEqual(decision.requiresHumanReview, false);
  });

  await test('5.5 Authorized test environment error selects REVALIDATE_ONLY', () => {
    const decision = evaluateRecoveryDecision({
      task: { id: 'T1', recoveryAttemptsCount: 0 },
      policy: { enabled: true, userAuthorized: true, maxRecoveryAttempts: 3, permittedClassifications: [FAILURE_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR] },
      classificationResult: { classification: FAILURE_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR }
    });
    assert.strictEqual(decision.decision, RECOVERY_DECISIONS.REVALIDATE_ONLY);
    assert.strictEqual(decision.requiresHumanReview, false);
  });

  // -------------------------------------------------------------------------
  // 6. MilestoneCoordinator Progression & Worker Context Scoping
  // -------------------------------------------------------------------------
  await test('6.1 Single-goal task decomposes into 1 milestone cleanly', () => {
    const t = { id: `T-SINGLE-${Date.now()}`, prompt: 'Create landing page', durationMs: 180000 };
    upsertTask(t);
    const plan = { taskDescription: 'Build landing page', targetFile: 'index.html', acceptanceCriteria: ['HTML5'] };
    const contract = { targetFiles: ['index.html'], acceptanceCriteria: ['HTML5'] };

    const ms = MilestoneCoordinator.decomposeTaskIntoMilestones(t, plan, contract);
    assert.strictEqual(ms.length, 1);
    assert.strictEqual(ms[0].sequenceOrder, 1);
    assert.strictEqual(ms[0].status, MILESTONE_STATES.READY);
    assert.deepStrictEqual(ms[0].requiredDeliverables, ['index.html']);
  });

  await test('6.2 Multi-stage task decomposes with sequential dependency chain', () => {
    const t = { id: `T-MULTI-${Date.now()}`, prompt: 'Full stack app' };
    upsertTask(t);
    const plan = {
      taskDescription: 'Full stack app',
      milestones: [
        { sequenceOrder: 1, objective: 'Setup backend API', targetFiles: ['server.js'], acceptanceCriteria: ['Express running'] },
        { sequenceOrder: 2, objective: 'Setup frontend UI', targetFiles: ['index.html'], acceptanceCriteria: ['React mounted'] }
      ]
    };
    const contract = { targetFiles: ['server.js', 'index.html'], acceptanceCriteria: ['Express running', 'React mounted'] };

    const ms = MilestoneCoordinator.decomposeTaskIntoMilestones(t, plan, contract);
    assert.strictEqual(ms.length, 2);
    assert.strictEqual(ms[0].status, MILESTONE_STATES.READY);
    assert.strictEqual(ms[1].status, MILESTONE_STATES.PENDING);
    assert.strictEqual(ms[1].dependencies.length, 1);
    assert.strictEqual(ms[1].dependencies[0], ms[0].id);

    // Progression: Next ready milestone should be milestone 1
    const next1 = MilestoneCoordinator.resolveNextMilestone(t.id);
    assert.strictEqual(next1.id, ms[0].id);

    // Complete milestone 1
    MilestoneCoordinator.markMilestonePassed(ms[0].id, { passed: true });

    // Progression: Now milestone 2 should become READY
    const next2 = MilestoneCoordinator.resolveNextMilestone(t.id);
    assert.strictEqual(next2.id, ms[1].id);
    assert.strictEqual(next2.status, MILESTONE_STATES.READY);

    // Scoped context: Milestone 2 context should reference passed Milestone 1 without leaking instructions
    const scopedCtx = MilestoneCoordinator.buildScopedWorkerContext(t, next2, contract, ms);
    assert.ok(scopedCtx.scopedPrompt.includes('ACTIVE MILESTONE [2]'));
    assert.ok(scopedCtx.scopedPrompt.includes('PREVIOUS COMPLETED MILESTONES'));
    assert.deepStrictEqual(scopedCtx.targetFiles, ['index.html']);
  });

  // -------------------------------------------------------------------------
  // 7. CompletionGateEvaluator Milestone Enforcement
  // -------------------------------------------------------------------------
  await test('7.1 CompletionGate blocks technical verification when milestones are pending or failed', () => {
    const evaluator = new CompletionGateEvaluator();
    const taskObj = { id: `T-GATE-${Date.now()}`, status: 'IMPLEMENTING' };

    const result = evaluator.evaluate({
      task: taskObj,
      contract: { targetFiles: ['index.html'], workspaceRoot: process.cwd() },
      skipDiskCheck: true,
      testEvidence: { passed: true },
      analystVerification: { aligned: true, verdict: 'ALIGNED' },
      qaReview: { isApproved: true, qaVerdict: 'APPROVED' },
      milestones: [
        { id: 'M1', objective: 'Step 1', status: 'PASSED' },
        { id: 'M2', objective: 'Step 2', status: 'FAILED' }
      ]
    });

    assert.strictEqual(result.isTechnicallyVerified, false);
    assert.strictEqual(result.gateStatus, 'REVIEW_REQUIRED');
    assert.ok(result.verificationAssessment.blockers.some(b => b.includes('Mandatory milestone(s) not passed')));
  });

  await test('7.2 CompletionGate grants technical verification when all milestones passed and evidence is complete', () => {
    const evaluator = new CompletionGateEvaluator();
    const taskObj = { id: `T-GATE-PASS-${Date.now()}`, status: 'COMPLETED' };

    const result = evaluator.evaluate({
      task: taskObj,
      contract: { targetFiles: ['package.json'], workspaceRoot: process.cwd() },
      skipDiskCheck: true,
      testEvidence: { passed: true },
      analystVerification: { aligned: true, verdict: 'ALIGNED' },
      qaReview: { isApproved: true, qaVerdict: 'APPROVED' },
      milestones: [
        { id: 'M1', objective: 'Step 1', status: 'PASSED' },
        { id: 'M2', objective: 'Step 2', status: 'PASSED' }
      ]
    });

    assert.strictEqual(result.isTechnicallyVerified, true);
    assert.strictEqual(result.gateStatus, 'TECHNICALLY_VERIFIED');
  });

  // -------------------------------------------------------------------------
  // 8. Fastify API Endpoints
  // -------------------------------------------------------------------------
  await test('8.1 GET /api/tasks/:id/milestones returns milestone list', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/tasks/${encodeURIComponent(testTaskId)}/milestones`,
      headers: authHeaders
    });
    assert.strictEqual(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.strictEqual(body.taskId, testTaskId);
    assert.ok(Array.isArray(body.milestones));
  });

  await test('8.2 GET and PUT /api/tasks/:id/recovery-policy', async () => {
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/tasks/${encodeURIComponent(testTaskId)}/recovery-policy`,
      headers: authHeaders
    });
    assert.strictEqual(getRes.statusCode, 200);
    const getBody = JSON.parse(getRes.body);
    assert.strictEqual(getBody.taskId, testTaskId);
    assert.ok(getBody.policy);

    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/tasks/${encodeURIComponent(testTaskId)}/recovery-policy`,
      headers: authHeaders,
      payload: {
        maxRecoveryAttempts: 4,
        maxAllowedRevisions: 3
      }
    });
    assert.strictEqual(putRes.statusCode, 200);
    const putBody = JSON.parse(putRes.body);
    assert.strictEqual(putBody.policy.maxRecoveryAttempts, 4);
    assert.strictEqual(putBody.policy.maxAllowedRevisions, 3);
  });

  await test('8.3 POST /api/tasks/:id/recovery/pause and resume', async () => {
    const pauseRes = await app.inject({
      method: 'POST',
      url: `/api/tasks/${encodeURIComponent(testTaskId)}/recovery/pause`,
      headers: authHeaders,
      payload: {}
    });
    assert.strictEqual(pauseRes.statusCode, 200);
    const pauseBody = JSON.parse(pauseRes.body);
    assert.strictEqual(pauseBody.autoRecoveryStatus, 'PAUSED');

    const resumeRes = await app.inject({
      method: 'POST',
      url: `/api/tasks/${encodeURIComponent(testTaskId)}/recovery/resume`,
      headers: authHeaders,
      payload: {}
    });
    assert.strictEqual(resumeRes.statusCode, 200);
    const resumeBody = JSON.parse(resumeRes.body);
    assert.strictEqual(resumeBody.autoRecoveryStatus, 'RECOVERING');
  });

  // -------------------------------------------------------------------------
  // 9. Historical Data Integrity
  // -------------------------------------------------------------------------
  await test('9.1 Historical tasks remain intact and unmutated', () => {
    const t1 = getTask('TASK-1792291284995-1rsc');
    const t2 = getTask('TASK-1792283377867-p33i');
    const t3 = getTask('TASK-1792220766358-co0z');

    assert.ok(t1, 'Historical task 1rsc exists');
    assert.strictEqual(t1.status, 'COMPLETED');
    assert.ok(t2, 'Historical task p33i exists');
    assert.strictEqual(t2.status, 'FAILED');
    assert.ok(t3, 'Historical task co0z exists');
    assert.strictEqual(t3.status, 'NEEDS_HUMAN_REVIEW');
  });

  await app.close();

  console.log('========================================================================');
  console.log(`  PHASE 10.12 TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('========================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
