/**
 * Fastify Server & API Acceptance Test
 * Verifies Phase 10C API endpoints, host/origin security, CSRF guard, and task handling.
 */

const assert = require('assert');
const path = require('path');
const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const { getDb } = require('../src/db');

async function runTests() {
  console.log('--- STARTING SERVER API ACCEPTANCE TESTS ---');
  let passed = 0;
  let failed = 0;

  const app = await buildApp({ port: 3099, logger: false });
  const sessionToken = getOrCreateSessionToken();

  const testCases = [
    {
      name: '1. Health endpoint returns 200 and connected DB',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          headers: { host: '127.0.0.1:3099' }
        });
        assert.strictEqual(res.statusCode, 200);
        const data = JSON.parse(res.payload);
        assert.strictEqual(data.status, 'ok');
        assert.strictEqual(data.database, 'connected');
        assert.strictEqual(data.service, 'ade-orchestrator');
      }
    },
    {
      name: '2. Session endpoint returns authentication token',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/auth/session',
          headers: { host: '127.0.0.1:3099' }
        });
        assert.strictEqual(res.statusCode, 200);
        const data = JSON.parse(res.payload);
        assert.strictEqual(typeof data.token, 'string');
        assert.strictEqual(data.token.length, 64);
      }
    },
    {
      name: '3. Host header guard blocks external/unauthorized hosts',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          headers: { host: 'malicious-domain.com:3099' }
        });
        assert.strictEqual(res.statusCode, 403);
        const data = JSON.parse(res.payload);
        assert.match(data.message, /Invalid Host header/);
      }
    },
    {
      name: '4. Origin guard blocks unauthorized cross-origin requests',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          headers: {
            host: '127.0.0.1:3099',
            origin: 'http://attacker-controlled-site.com'
          }
        });
        assert.strictEqual(res.statusCode, 403);
        const data = JSON.parse(res.payload);
        assert.match(data.message, /Cross-Origin request/);
      }
    },
    {
      name: '5. CSRF guard rejects state-changing requests without session token or header',
      fn: async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/tasks',
          headers: { host: '127.0.0.1:3099' },
          payload: { prompt: 'Test task', workspace: ALLOWED_SANDBOX_ROOT }
        });
        assert.strictEqual(res.statusCode, 403);
        const data = JSON.parse(res.payload);
        assert.match(data.message, /CSRF/i);
      }
    },
    {
      name: '6. Agent registry listing returns registered agents and roles',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/agents',
          headers: { host: '127.0.0.1:3099' }
        });
        assert.strictEqual(res.statusCode, 200);
        const data = JSON.parse(res.payload);
        assert.ok(Array.isArray(data.agents));
        assert.ok(data.agents.some((a) => a.id === 'codex'));
        assert.ok(data.agents.some((a) => a.id === 'antigravity'));
        assert.strictEqual(data.currentRoles.orchestrator, 'codex');
        assert.strictEqual(data.currentRoles.implementer, 'antigravity');
      }
    },
    {
      name: '7. Role configuration rejects incompatible agent roles',
      fn: async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/agents/roles',
          headers: {
            host: '127.0.0.1:3099',
            'x-session-token': sessionToken
          },
          payload: {
            roles: { analyst: 'antigravity' }
          }
        });
        assert.strictEqual(res.statusCode, 400);
        const data = JSON.parse(res.payload);
        assert.match(data.message, /does not support role "analyst"/);
      }
    },
    {
      name: '8. Workspace discovery lists sandbox folders',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/workspaces',
          headers: { host: '127.0.0.1:3099' }
        });
        assert.strictEqual(res.statusCode, 200);
        const data = JSON.parse(res.payload);
        assert.strictEqual(data.sandboxRoot.toLowerCase(), ALLOWED_SANDBOX_ROOT.toLowerCase());
        assert.ok(Array.isArray(data.workspaces));
      }
    },
    {
      name: '9. Workspace validation rejects paths outside sandbox boundary',
      fn: async () => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/workspaces/validate',
          headers: {
            host: '127.0.0.1:3099',
            'x-session-token': sessionToken
          },
          payload: {
            workspacePath: 'C:\\Windows\\System32'
          }
        });
        assert.strictEqual(res.statusCode, 200);
        const data = JSON.parse(res.payload);
        assert.strictEqual(data.valid, false);
        assert.match(data.error, /resolves outside (authorized sandbox root|all authorized workspace roots)/);
      }
    },
    {
      name: '10. Settings API gets and updates configuration',
      fn: async () => {
        const resGet = await app.inject({
          method: 'GET',
          url: '/api/settings',
          headers: { host: '127.0.0.1:3099' }
        });
        assert.strictEqual(resGet.statusCode, 200);
        const settings = JSON.parse(resGet.payload);
        assert.strictEqual(typeof settings.planningTimeoutMs, 'number');

        const resPost = await app.inject({
          method: 'POST',
          url: '/api/settings',
          headers: {
            host: '127.0.0.1:3099',
            'x-session-token': sessionToken
          },
          payload: {
            planningTimeoutMs: 75000
          }
        });
        assert.strictEqual(resPost.statusCode, 200);
        const updated = JSON.parse(resPost.payload);
        assert.strictEqual(updated.settings.planningTimeoutMs, 75000);
      }
    },
    {
      name: '11. Task creation, cancellation, and retrieval flow',
      fn: async () => {
        // Choose an existing sandbox workspace (e.g. product-beta)
        const targetWs = path.join(ALLOWED_SANDBOX_ROOT, 'product-beta');

        // Create task without async execution (or async false) to test submission
        const resCreate = await app.inject({
          method: 'POST',
          url: '/api/tasks',
          headers: {
            host: '127.0.0.1:3099',
            'x-session-token': sessionToken
          },
          payload: {
            prompt: 'Test task for server validation',
            workspace: targetWs,
            async: true // returns immediately with 201
          }
        });
        assert.strictEqual(resCreate.statusCode, 201);
        const created = JSON.parse(resCreate.payload);
        assert.strictEqual(created.success, true);
        const taskId = created.taskId;

        // Retrieve task by ID
        const resGet = await app.inject({
          method: 'GET',
          url: `/api/tasks/${taskId}`,
          headers: { host: '127.0.0.1:3099' }
        });
        assert.strictEqual(resGet.statusCode, 200);
        const taskData = JSON.parse(resGet.payload);
        assert.strictEqual(taskData.task.id, taskId);

        // Cancel task
        const resCancel = await app.inject({
          method: 'POST',
          url: `/api/tasks/${taskId}/cancel`,
          headers: {
            host: '127.0.0.1:3099',
            'x-session-token': sessionToken
          },
          payload: { reason: 'Test cancellation' }
        });
        assert.strictEqual(resCancel.statusCode, 200);

        // Check cancelled state
        const resCheck = await app.inject({
          method: 'GET',
          url: `/api/tasks/${taskId}`,
          headers: { host: '127.0.0.1:3099' }
        });
        const cancelledData = JSON.parse(resCheck.payload);
        assert.strictEqual(cancelledData.task.status, 'CANCELLED');
      }
    },
    {
      name: '12. Static Web UI serves production index.html bundle',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/',
          headers: { host: '127.0.0.1:3099' }
        });
        assert.strictEqual(res.statusCode, 200);
        assert.ok(res.headers['content-type'].includes('text/html'));
        assert.ok(res.payload.includes('<div id="root">') || res.payload.includes('ADE Orchestrator'));
      }
    },
    {
      name: '13. Server restarts safely recover non-terminal tasks as INTERRUPTED',
      fn: async () => {
        const db = getDb();
        const testTaskId = `TEST-CRASH-${Date.now()}`;
        const insertStmt = db.prepare(`
          INSERT INTO tasks (id, prompt, workspace, status, created_at, updated_at)
          VALUES (?, ?, ?, 'IMPLEMENTING', datetime('now'), datetime('now'))
        `);
        insertStmt.run(testTaskId, 'Crashing task simulation', ALLOWED_SANDBOX_ROOT);

        const { recoverInterruptedTasks } = require('../src/db');
        const recoveredCount = recoverInterruptedTasks();
        assert.ok(recoveredCount >= 1);

        const taskRow = db.prepare('SELECT status, error_json FROM tasks WHERE id = ?').get(testTaskId);
        assert.strictEqual(taskRow.status, 'INTERRUPTED');
        const error = JSON.parse(taskRow.error_json);
        assert.strictEqual(error.code, 'TASK_INTERRUPTED_BY_RESTART');
      }
    }
  ];

  for (const tc of testCases) {
    try {
      await tc.fn();
      console.log(`[PASS] ${tc.name}`);
      passed++;
    } catch (err) {
      console.error(`[FAIL] ${tc.name}:`, err.message);
      failed++;
    }
  }

  await app.close();
  console.log(`\nResults: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
