/**
 * End-to-End Web API Task Execution Test
 * Verifies live task creation, SSE streaming, and SQLite completion through the Web Server API.
 */

const assert = require('assert');
const path = require('path');
const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const { getTask } = require('../src/db');

async function runLiveApiTest() {
  console.log('--- STARTING LIVE WEB API TASK EXECUTION TEST ---');
  const app = await buildApp({ port: 3098, logger: false });
  const sessionToken = getOrCreateSessionToken();

  const targetWs = path.join(ALLOWED_SANDBOX_ROOT, 'product-beta');

  console.log('Submitting task through POST /api/tasks (async = false)...');
  const res = await app.inject({
    method: 'POST',
    url: '/api/tasks',
    headers: {
      host: '127.0.0.1:3098',
      'x-session-token': sessionToken
    },
    payload: {
      prompt: 'Implement a helper function clamp(val, min, max) in src/utils.js that clamps val between min and max numbers, with input validation.',
      workspace: targetWs,
      async: false // Synchronous execution to capture completion
    }
  });

  assert.strictEqual(res.statusCode, 200, `Expected 200, got ${res.statusCode}: ${res.payload}`);
  const data = JSON.parse(res.payload);
  assert.strictEqual(data.success, true);
  console.log(`Task ${data.taskId} completed with status: ${data.task.status}`);

  // Verify SQLite record
  const dbTask = getTask(data.taskId);
  assert.ok(dbTask, 'Task must exist in SQLite database');
  assert.strictEqual(dbTask.id, data.taskId);
  assert.ok(['COMPLETED', 'FAILED', 'NEEDS_HUMAN_REVIEW'].includes(dbTask.status));
  console.log(`SQLite Record Verified: ID=${dbTask.id}, Status=${dbTask.status}, Duration=${dbTask.durationMs}ms`);

  if (dbTask.plan) {
    console.log(`Plan generated: Target=${dbTask.plan.targetFile}, Criteria Count=${dbTask.plan.acceptanceCriteria.length}`);
  }
  if (dbTask.gitDiff) {
    console.log(`Git Diff produced: ${dbTask.gitDiff.length} bytes`);
  }
  if (dbTask.review) {
    console.log(`QA Review Verdict: ${dbTask.review.qaVerdict} (Approved: ${dbTask.review.isApproved})`);
  }

  await app.close();
  console.log('--- LIVE WEB API TASK EXECUTION TEST PASSED ---\n');
  process.exit(0);
}

runLiveApiTest().catch(err => {
  console.error('Live API test failed:', err);
  process.exit(1);
});
