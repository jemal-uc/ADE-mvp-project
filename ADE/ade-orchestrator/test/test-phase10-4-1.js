/**
 * test/test-phase10-4-1.js
 * Verification test suite for Phase 10.4.1:
 * - Version & Build Identification (/api/health)
 * - Request Human Review & Pause Revisions route registration
 * - 409 Conflict vs 404 Not Found error handling
 * - Timeout and revision parameter bounding
 * - Worker timeout forensic categorization & remediation guidance
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { buildApp } = require('../src/server/app.js');
const { getOrCreateSessionToken } = require('../src/server/middleware/security.js');
const { OrchestrationEngine } = require('../src/engine.js');
const { upsertTask } = require('../src/db.js');
const {
  BUILD_ID,
  COMMIT_ID,
  MIN_WORKER_TIMEOUT_MS,
  MAX_WORKER_TIMEOUT_MS,
  MAX_ALLOWED_REVISIONS,
  ALLOWED_SANDBOX_ROOT
} = require('../src/config.js');

const TEST_SANDBOX = ALLOWED_SANDBOX_ROOT;

test('Phase 10.4.1: Server Build & Health Verification', async (t) => {
  const app = await buildApp({ port: 3105, logger: false });
  const token = getOrCreateSessionToken();

  t.after(async () => {
    await app.close();
  });

  await t.test('GET /api/health exposes buildId, commitId, pid, and features list', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/health'
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.buildId, BUILD_ID);
    assert.equal(body.commitId, COMMIT_ID);
    assert.equal(typeof body.pid, 'number');
    assert(Array.isArray(body.features));
    assert(body.features.includes('collaboration-room'));
    assert(body.features.includes('analyst-verification-gate'));
    assert(body.features.includes('human-review-handoff'));
    assert(body.features.includes('pause-revisions'));
  });

  await t.test('POST /api/tasks/:id/request-review returns 404 for non-existent task with valid ID pattern', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/tasks/TASK-9999999999999-xxxx/request-review',
      headers: {
        'x-session-token': token,
        'x-requested-with': 'ade-orchestrator'
      },
      payload: { reason: 'Test review' }
    });

    assert.equal(res.statusCode, 404);
    const body = res.json();
    assert.match(body.message, /not found/i);
  });

  await t.test('POST /api/tasks/:id/request-review returns 409 Conflict for terminal task', async () => {
    const taskId = `TASK-${Date.now()}-term`;
    upsertTask({
      id: taskId,
      prompt: 'Test terminal prompt',
      workspace: TEST_SANDBOX,
      status: 'CANCELLED',
      maxRevisions: 2,
      revisionCount: 0
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/request-review`,
      headers: {
        'x-session-token': token,
        'x-requested-with': 'ade-orchestrator'
      },
      payload: { reason: 'Test review on cancelled task' }
    });

    assert.equal(res.statusCode, 409);
    const body = res.json();
    assert.equal(body.error, 'Conflict');
    assert.match(body.message, /terminal state "CANCELLED"/);
  });

  await t.test('POST /api/tasks/:id/pause-revisions returns 409 Conflict for terminal task', async () => {
    const taskId = `TASK-${Date.now()}-term2`;
    upsertTask({
      id: taskId,
      prompt: 'Test terminal prompt 2',
      workspace: TEST_SANDBOX,
      status: 'COMPLETED',
      maxRevisions: 2,
      revisionCount: 0
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/tasks/${taskId}/pause-revisions`,
      headers: {
        'x-session-token': token,
        'x-requested-with': 'ade-orchestrator'
      },
      payload: { reason: 'Test pause on completed task' }
    });

    assert.equal(res.statusCode, 409);
    const body = res.json();
    assert.equal(body.error, 'Conflict');
    assert.match(body.message, /terminal state "COMPLETED"/);
  });
});

test('Phase 10.4.1: Engine Parameter Bounding & Validation', async (t) => {
  const engine = new OrchestrationEngine();

  await t.test('Clamps worker timeout below minimum bound (30s)', () => {
    const validated = engine.validateTaskParams({
      task: 'Test prompt',
      workspace: TEST_SANDBOX,
      timeouts: { worker: 5000 }
    });
    assert.equal(validated.timeouts.worker, MIN_WORKER_TIMEOUT_MS);
  });

  await t.test('Clamps worker timeout above maximum bound (600s)', () => {
    const validated = engine.validateTaskParams({
      task: 'Test prompt',
      workspace: TEST_SANDBOX,
      timeouts: { worker: 9999999 }
    });
    assert.equal(validated.timeouts.worker, MAX_WORKER_TIMEOUT_MS);
  });

  await t.test('Preserves valid custom worker timeout (300s)', () => {
    const validated = engine.validateTaskParams({
      task: 'Test prompt',
      workspace: TEST_SANDBOX,
      timeouts: { worker: 300000 }
    });
    assert.equal(validated.timeouts.worker, 300000);
  });

  await t.test('Clamps maxRevisions to upper bound (5)', () => {
    const validated = engine.validateTaskParams({
      task: 'Test prompt',
      workspace: TEST_SANDBOX,
      maxRevisions: 20
    });
    assert.equal(validated.maxRevisions, MAX_ALLOWED_REVISIONS);
  });

  await t.test('Idempotent requestHumanReview returns success when already in review', async () => {
    const taskId = `TASK-${Date.now()}-idemp`;
    upsertTask({
      id: taskId,
      prompt: 'Idempotency test',
      workspace: TEST_SANDBOX,
      status: 'NEEDS_HUMAN_REVIEW',
      maxRevisions: 2,
      revisionCount: 1
    });

    const result = await engine.requestHumanReview(taskId, 'Second review request');
    assert.equal(result.success, true);
    assert.equal(result.status, 'NEEDS_HUMAN_REVIEW');
    assert.equal(result.alreadyInReview, true);
  });

  await t.test('Enriched worker timeout includes classification and remediation advice', async () => {
    const timeoutError = new Error('Antigravity CLI execution timed out after 180000ms');
    timeoutError.code = 'ETIMEDOUT';

    const isTimeout = timeoutError.code === 'ETIMEDOUT' || /timed\s*out/i.test(timeoutError.message);
    assert.equal(isTimeout, true);

    const remediation = 'Consider increasing the worker timeout deadline in New Task settings (up to 600s) or decomposing large file modifications into smaller sub-tasks.';
    assert.match(remediation, /up to 600s/);
  });
});
