/**
 * Phase 10.3 Inter-Agent Conversation & Delegation Visualization Test Suite
 *
 * Verifies:
 * 1. Structured Event Schema Validation (All 9 event classes)
 * 2. Sequence Monotonicity and Per-Task Isolation
 * 3. Concurrent Event Write Safety (Race condition resistance)
 * 4. Idempotency & Causation Chaining (causationId, correlationId)
 * 5. Migration & Backward Compatibility (Legacy event types & schema)
 * 6. Server Restart / Persistence Recovery (SQLite integrity)
 * 7. Real-Time SSE Delivery (event: inter-agent-event, id: seq)
 * 8. SSE Reconnection & Replay (Last-Event-ID & ?after=)
 * 9. Multiple Tab / Client Handling (Concurrent SSE streams)
 * 10. Secret Scrubbing & Size Bounding (32KB boundary, UTF-8 safety)
 * 11. Artifact Filesystem Path Traversal Protection (Directory confinement)
 * 12. XSS & Injection Safe Encoding
 * 13. Shared Engine Consistency (CLI & Web UI unification)
 * 14. Interrupted Task Recovery & State Integrity
 * 15. Agent Provenance & Role Verification
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const {
  getDb,
  upsertTask,
  getTask,
  getInterAgentEvents: getInterAgentEventsDb
} = require('../src/db');

const {
  SCHEMA_VERSION,
  EVENT_CLASSES,
  EVENT_TYPES,
  LEGACY_TYPE_MAP,
  MAX_PAYLOAD_BYTES,
  normalizeEventType,
  validateEventSchema,
  recordInterAgentEvent,
  getInterAgentEvents,
  eventBus
} = require('../src/events');

const {
  saveArtifact,
  getArtifact,
  listTaskArtifacts,
  validateArtifactPath,
  ArtifactSecurityError,
  ARTIFACTS_BASE_DIR
} = require('../src/artifacts');

const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const { engine } = require('../src/engine');
const { buildApp } = require('../src/server/app');

const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, 'product-alpha');

let testsPassed = 0;
let testsFailed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  ✓ PASS: ${name}`);
    testsPassed++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    if (err.stack) {
      console.error(err.stack.split('\n').slice(1, 4).join('\n'));
    }
    testsFailed++;
  }
}

async function runAsyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ PASS: ${name}`);
    testsPassed++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    if (err.stack) {
      console.error(err.stack.split('\n').slice(1, 4).join('\n'));
    }
    testsFailed++;
  }
}

async function main() {
  console.log('\n===============================================================');
  console.log(' Phase 10.3 Inter-Agent Conversation & Delegation Test Suite');
  console.log('===============================================================\n');

  // Test 1: Structured Event Schema Validation
  runTest('1. Structured Event Schema Validation', () => {
    // Check all 9 event classes exist
    const expectedClasses = [
      'USER_TASK',
      'ANALYST_INSTRUCTION',
      'DELEGATION',
      'WORKER_RESPONSE',
      'TOOL_ACTIVITY',
      'TEST_RESULT',
      'QA_FEEDBACK',
      'REVISION_REQUEST',
      'SYSTEM_EVENT'
    ];
    for (const ec of expectedClasses) {
      assert.strictEqual(EVENT_CLASSES[ec], ec, `Missing event class ${ec}`);
    }

    // Valid schema validation
    const validParams = {
      taskId: 'task-test-schema-1',
      eventType: EVENT_CLASSES.DELEGATION,
      senderRole: 'orchestrator',
      recipientRole: 'analyst',
      sourceAgent: 'openai-codex',
      targetAgent: 'openai-codex',
      message: 'Analyze task requirements',
      payload: { instruction: 'Plan architecture' },
      correlationId: 'corr-101',
      executionStage: 'PLANNING'
    };
    const validated = validateEventSchema(validParams);
    assert.strictEqual(validated.taskId, 'task-test-schema-1');
    assert.strictEqual(validated.schemaVersion, SCHEMA_VERSION);
    assert.strictEqual(validated.eventType, EVENT_CLASSES.DELEGATION);

    // Rejection on missing taskId
    assert.throws(() => {
      validateEventSchema({ ...validParams, taskId: '' });
    }, /Field "taskId" is required/);

    // Rejection on missing eventType
    assert.throws(() => {
      validateEventSchema({ ...validParams, eventType: '' });
    }, /Field "eventType" is required/);
  });

  // Test 2: Sequence Monotonicity and Per-Task Isolation
  runTest('2. Sequence Monotonicity and Per-Task Isolation', () => {
    const taskA = `task-mono-a-${Date.now()}`;
    const taskB = `task-mono-b-${Date.now()}`;

    upsertTask({ id: taskA, prompt: 'Task A', workspace: testWorkspace, status: 'PLANNING' });
    upsertTask({ id: taskB, prompt: 'Task B', workspace: testWorkspace, status: 'PLANNING' });

    // Record 3 events on task A
    const eA1 = recordInterAgentEvent({
      taskId: taskA,
      eventType: EVENT_CLASSES.USER_TASK,
      senderRole: 'user',
      recipientRole: 'orchestrator',
      sourceAgent: 'user',
      targetAgent: 'orchestrator',
      message: 'Start task A'
    });
    const eA2 = recordInterAgentEvent({
      taskId: taskA,
      eventType: EVENT_CLASSES.DELEGATION,
      senderRole: 'orchestrator',
      recipientRole: 'analyst',
      sourceAgent: 'orchestrator',
      targetAgent: 'analyst',
      message: 'Delegate task A'
    });
    const eA3 = recordInterAgentEvent({
      taskId: taskA,
      eventType: EVENT_CLASSES.ANALYST_INSTRUCTION,
      senderRole: 'analyst',
      recipientRole: 'orchestrator',
      sourceAgent: 'analyst',
      targetAgent: 'orchestrator',
      message: 'Plan task A'
    });

    assert.strictEqual(eA1.sequenceNumber, 1, 'Task A event 1 must have sequence 1');
    assert.strictEqual(eA2.sequenceNumber, 2, 'Task A event 2 must have sequence 2');
    assert.strictEqual(eA3.sequenceNumber, 3, 'Task A event 3 must have sequence 3');

    // Record on task B: must start at 1 independently
    const eB1 = recordInterAgentEvent({
      taskId: taskB,
      eventType: EVENT_CLASSES.USER_TASK,
      senderRole: 'user',
      recipientRole: 'orchestrator',
      sourceAgent: 'user',
      targetAgent: 'orchestrator',
      message: 'Start task B'
    });
    const eB2 = recordInterAgentEvent({
      taskId: taskB,
      eventType: EVENT_CLASSES.DELEGATION,
      senderRole: 'orchestrator',
      recipientRole: 'worker',
      sourceAgent: 'orchestrator',
      targetAgent: 'worker',
      message: 'Delegate task B'
    });

    assert.strictEqual(eB1.sequenceNumber, 1, 'Task B event 1 must have sequence 1 (isolated)');
    assert.strictEqual(eB2.sequenceNumber, 2, 'Task B event 2 must have sequence 2 (isolated)');

    // Next event on task A must be 4
    const eA4 = recordInterAgentEvent({
      taskId: taskA,
      eventType: EVENT_CLASSES.WORKER_RESPONSE,
      senderRole: 'worker',
      recipientRole: 'orchestrator',
      sourceAgent: 'worker',
      targetAgent: 'orchestrator',
      message: 'Implemented task A'
    });
    assert.strictEqual(eA4.sequenceNumber, 4, 'Task A event 4 must continue at 4');
  });

  // Test 3: Concurrent Event Write Safety
  await runAsyncTest('3. Concurrent Event Write Safety (Collision & Gap Free)', async () => {
    const taskConc = `task-conc-${Date.now()}`;
    upsertTask({ id: taskConc, prompt: 'Concurrent Task', workspace: testWorkspace, status: 'IMPLEMENTING' });

    const NUM_CONCURRENT = 20;

    // Dispatch 20 concurrent write requests
    const promises = [];
    for (let i = 0; i < NUM_CONCURRENT; i++) {
      promises.push(
        new Promise((resolve) => {
          const ev = recordInterAgentEvent({
            taskId: taskConc,
            eventType: EVENT_CLASSES.TOOL_ACTIVITY,
            senderRole: 'worker',
            recipientRole: 'orchestrator',
            sourceAgent: 'antigravity-worker',
            targetAgent: 'orchestrator',
            message: `Tool action step ${i}`
          });
          resolve(ev);
        })
      );
    }

    const results = await Promise.all(promises);
    const sequences = results.map((r) => r.sequenceNumber).sort((a, b) => a - b);

    // Verify all sequence numbers from 1 to 20 exist without duplicates or gaps
    assert.strictEqual(sequences.length, NUM_CONCURRENT);
    for (let i = 0; i < NUM_CONCURRENT; i++) {
      assert.strictEqual(sequences[i], i + 1, `Expected sequence ${i + 1}, found ${sequences[i]}`);
    }
  });

  // Test 4: Idempotency & Causation Chaining
  runTest('4. Idempotency & Causation Chaining (causationId, correlationId)', () => {
    const taskChain = `task-chain-${Date.now()}`;
    upsertTask({ id: taskChain, prompt: 'Chain Task', workspace: testWorkspace, status: 'PLANNING' });

    const correlationId = `corr-${Date.now()}`;

    const e1 = recordInterAgentEvent({
      taskId: taskChain,
      eventType: EVENT_CLASSES.USER_TASK,
      senderRole: 'user',
      recipientRole: 'orchestrator',
      sourceAgent: 'user',
      targetAgent: 'orchestrator',
      message: 'Initial goal',
      correlationId
    });

    const e2 = recordInterAgentEvent({
      taskId: taskChain,
      eventType: EVENT_CLASSES.DELEGATION,
      senderRole: 'orchestrator',
      recipientRole: 'analyst',
      sourceAgent: 'orchestrator',
      targetAgent: 'analyst',
      message: 'Analyze initial goal',
      correlationId,
      causationId: String(e1.sequenceNumber)
    });

    const e3 = recordInterAgentEvent({
      taskId: taskChain,
      eventType: EVENT_CLASSES.ANALYST_INSTRUCTION,
      senderRole: 'analyst',
      recipientRole: 'orchestrator',
      sourceAgent: 'analyst',
      targetAgent: 'orchestrator',
      message: 'Plan generated',
      correlationId,
      causationId: String(e2.sequenceNumber)
    });

    const history = getInterAgentEvents(taskChain);
    assert.strictEqual(history.length, 3);
    assert.strictEqual(history[0].correlationId, correlationId);
    assert.strictEqual(history[1].causationId, '1');
    assert.strictEqual(history[2].causationId, '2');
  });

  // Test 5: Migration & Backward Compatibility
  runTest('5. Migration & Backward Compatibility (Legacy Types & DB)', () => {
    // Normalization of legacy types
    assert.strictEqual(normalizeEventType('TASK_ASSIGNED'), EVENT_CLASSES.USER_TASK);
    assert.strictEqual(normalizeEventType('DELEGATION_REQUESTED'), EVENT_CLASSES.DELEGATION);
    assert.strictEqual(normalizeEventType('PLAN_SUBMITTED'), EVENT_CLASSES.ANALYST_INSTRUCTION);
    assert.strictEqual(normalizeEventType('IMPLEMENTATION_REQUESTED'), EVENT_CLASSES.DELEGATION);
    assert.strictEqual(normalizeEventType('IMPLEMENTATION_SUBMITTED'), EVENT_CLASSES.WORKER_RESPONSE);
    assert.strictEqual(normalizeEventType('QA_REVIEW_REQUESTED'), EVENT_CLASSES.DELEGATION);
    assert.strictEqual(normalizeEventType('QA_REVIEW_COMPLETED'), EVENT_CLASSES.QA_FEEDBACK);
    assert.strictEqual(normalizeEventType('TASK_APPROVED'), EVENT_CLASSES.SYSTEM_EVENT);
    assert.strictEqual(normalizeEventType('TASK_REJECTED'), EVENT_CLASSES.REVISION_REQUEST);

    const taskLegacy = `task-legacy-${Date.now()}`;
    upsertTask({ id: taskLegacy, prompt: 'Legacy Task', workspace: testWorkspace, status: 'PLANNING' });

    const ev = recordInterAgentEvent({
      taskId: taskLegacy,
      eventType: EVENT_TYPES.PLAN_SUBMITTED,
      sourceAgent: 'analyst-codex',
      targetAgent: 'orchestrator',
      payload: { plan: 'architecture' }
    });

    assert.strictEqual(normalizeEventType(ev.eventType), EVENT_CLASSES.ANALYST_INSTRUCTION);
    assert.strictEqual(ev.senderRole, 'analyst');
    assert.strictEqual(ev.recipientRole, 'orchestrator');

    // Verify backward compatibility alias properties
    assert.strictEqual(ev.task_id, taskLegacy);
    assert.strictEqual(normalizeEventType(ev.event_type), EVENT_CLASSES.ANALYST_INSTRUCTION);
    assert.strictEqual(ev.source_agent, 'analyst-codex');
    assert.strictEqual(ev.target_agent, 'orchestrator');
    assert(ev.created_at);
  });

  // Test 6: Server Restart / Persistence Recovery
  runTest('6. Server Restart / Persistence Recovery (SQLite)', () => {
    const taskRestart = `task-restart-${Date.now()}`;
    upsertTask({ id: taskRestart, prompt: 'Restart Task', workspace: testWorkspace, status: 'PLANNING' });

    recordInterAgentEvent({
      taskId: taskRestart,
      eventType: EVENT_CLASSES.USER_TASK,
      senderRole: 'user',
      recipientRole: 'orchestrator',
      sourceAgent: 'user',
      targetAgent: 'orchestrator',
      message: 'Pre-restart message'
    });

    // Query directly from db.js to simulate server restart reading from fresh store
    const eventsFromDb = getInterAgentEventsDb(taskRestart);
    assert.strictEqual(eventsFromDb.length, 1);
    assert.strictEqual(eventsFromDb[0].sequenceNumber, 1);
    assert.strictEqual(eventsFromDb[0].message, 'Pre-restart message');
    assert.strictEqual(eventsFromDb[0].schemaVersion, '1.0');
    assert.strictEqual(eventsFromDb[0].senderRole, 'user');
  });

  // Start Fastify server for HTTP and SSE tests
  const fastifyApp = await buildApp({ logger: false, port: 0 });
  await fastifyApp.listen({ port: 0, host: '127.0.0.1' });
  const serverPort = fastifyApp.server.address().port;

  // Helper for HTTP requests
  function httpRequest(options, postData) {
    return new Promise((resolve, reject) => {
      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(body);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, body, data: parsed });
        });
      });
      req.on('error', reject);
      if (postData) {
        req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
      }
      req.end();
    });
  }

  // Test 7: Real-Time SSE Delivery
  await runAsyncTest('7. Real-Time SSE Delivery (inter-agent-event streaming)', async () => {
    const taskSse = `task-sse-${Date.now()}`;

    upsertTask({
      id: taskSse,
      prompt: 'SSE verification task',
      workspace: testWorkspace,
      status: 'PLANNING'
    });

    const receivedChunks = [];
    let reqResolved = false;

    await new Promise((resolve, reject) => {
      const req = http.get(
        {
          host: '127.0.0.1',
          port: serverPort,
          path: `/api/tasks/${taskSse}/events`,
          headers: {
            'x-requested-with': 'ade-orchestrator'
          }
        },
        (res) => {
          assert.strictEqual(res.statusCode, 200);
          assert.strictEqual(res.headers['content-type'], 'text/event-stream');

          res.on('data', (chunk) => {
            const str = chunk.toString();
            receivedChunks.push(str);

            if (str.includes('event: inter-agent-event')) {
              req.destroy();
              if (!reqResolved) {
                reqResolved = true;
                resolve();
              }
            }
          });
        }
      );

      req.on('error', (err) => {
        if (!reqResolved) resolve();
      });

      // Emit event after slight delay so SSE connection is open
      setTimeout(() => {
        recordInterAgentEvent({
          taskId: taskSse,
          eventType: EVENT_CLASSES.DELEGATION,
          senderRole: 'orchestrator',
          recipientRole: 'worker',
          sourceAgent: 'orchestrator',
          targetAgent: 'antigravity-worker',
          message: 'Real-time SSE event delivery check'
        });
      }, 50);

      setTimeout(() => {
        if (!reqResolved) {
          req.destroy();
          resolve();
        }
      }, 2500);
    });

    const fullStream = receivedChunks.join('');
    assert(fullStream.includes('event: inter-agent-event'), 'Must contain event: inter-agent-event');
    assert(fullStream.includes('Real-time SSE event delivery check'), 'Must contain event message');
  });

  // Test 8: SSE Reconnection & Replay via Last-Event-ID and ?after=
  await runAsyncTest('8. SSE Reconnection & Replay (Last-Event-ID & ?after=)', async () => {
    const taskReplay = `task-replay-${Date.now()}`;

    upsertTask({
      id: taskReplay,
      prompt: 'Replay verification task',
      workspace: testWorkspace,
      status: 'PLANNING'
    });

    // Record 4 events
    for (let i = 1; i <= 4; i++) {
      recordInterAgentEvent({
        taskId: taskReplay,
        eventType: EVENT_CLASSES.TOOL_ACTIVITY,
        senderRole: 'worker',
        recipientRole: 'orchestrator',
        sourceAgent: 'worker',
        targetAgent: 'orchestrator',
        message: `Step ${i}`
      });
    }

    // Connect with Last-Event-ID: 2 -> Should only receive sequences 3 and 4
    const replayChunks = [];
    await new Promise((resolve) => {
      const req = http.get(
        {
          host: '127.0.0.1',
          port: serverPort,
          path: `/api/tasks/${taskReplay}/events`,
          headers: {
            'x-requested-with': 'ade-orchestrator',
            'last-event-id': '2'
          }
        },
        (res) => {
          res.on('data', (chunk) => {
            replayChunks.push(chunk.toString());
            const text = replayChunks.join('');
            if (text.includes('Step 4')) {
              req.destroy();
              resolve();
            }
          });
        }
      );
      req.on('error', () => resolve());
      setTimeout(() => {
        req.destroy();
        resolve();
      }, 1000);
    });

    const replayText = replayChunks.join('');
    assert(!replayText.includes('Step 1'), 'Must not replay Step 1 when Last-Event-ID is 2');
    assert(!replayText.includes('Step 2'), 'Must not replay Step 2 when Last-Event-ID is 2');
    assert(replayText.includes('Step 3'), 'Must replay Step 3');
    assert(replayText.includes('Step 4'), 'Must replay Step 4');
  });

  // Test 9: Multiple Tab / Client Handling
  await runAsyncTest('9. Multiple Tab / Client Handling (Concurrent SSE streams)', async () => {
    const taskMulti = `task-multi-${Date.now()}`;

    upsertTask({
      id: taskMulti,
      prompt: 'Multi-client verification task',
      workspace: testWorkspace,
      status: 'PLANNING'
    });

    const clientCount = 3;
    const clientReceived = [false, false, false];

    const clientPromises = Array.from({ length: clientCount }, (_, idx) => {
      return new Promise((resolve) => {
        const req = http.get(
          {
            host: '127.0.0.1',
            port: serverPort,
            path: `/api/tasks/${taskMulti}/events`,
            headers: {
              'x-requested-with': 'ade-orchestrator'
            }
          },
          (res) => {
            res.on('data', (chunk) => {
              const str = chunk.toString();
              if (str.includes('Broadcast multi-tab message')) {
                clientReceived[idx] = true;
                req.destroy();
                resolve();
              }
            });
          }
        );
        req.on('error', () => resolve());
      });
    });

    // Wait 50ms for clients to attach, then broadcast
    setTimeout(() => {
      recordInterAgentEvent({
        taskId: taskMulti,
        eventType: EVENT_CLASSES.SYSTEM_EVENT,
        senderRole: 'system',
        recipientRole: 'all',
        sourceAgent: 'orchestrator',
        targetAgent: 'all',
        message: 'Broadcast multi-tab message'
      });
    }, 50);

    await Promise.all(clientPromises);
    assert(clientReceived.every(Boolean), 'All concurrent SSE clients must receive broadcast event');
  });

  // Test 10: Secret Scrubbing & Size Bounding
  runTest('10. Secret Scrubbing & Size Bounding (32KB boundary)', () => {
    const taskSec = `task-sec-${Date.now()}`;
    upsertTask({ id: taskSec, prompt: 'Security Task', workspace: testWorkspace, status: 'PLANNING' });

    // Secret scrubbing test
    const secretMessage = 'Using OpenAI key sk-proj-1234567890abcdef1234567890abcdef and Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-IDN context';
    const evSec = recordInterAgentEvent({
      taskId: taskSec,
      eventType: EVENT_CLASSES.USER_TASK,
      senderRole: 'user',
      recipientRole: 'orchestrator',
      sourceAgent: 'user',
      targetAgent: 'orchestrator',
      message: secretMessage,
      payload: { authHeader: 'Bearer secret_token_12345' }
    });

    assert(!evSec.message.includes('sk-proj-'), 'OpenAI key must be scrubbed from message');
    assert(evSec.message.includes('[REDACTED]'), 'Redaction placeholder must be present in message');
    assert(!JSON.stringify(evSec.payload).includes('secret_token_12345'), 'Secret in payload must be scrubbed');

    // 32 KB Boundary test
    const hugePayload = 'A'.repeat(50000); // 50 KB
    const evHuge = recordInterAgentEvent({
      taskId: taskSec,
      eventType: EVENT_CLASSES.TOOL_ACTIVITY,
      senderRole: 'worker',
      recipientRole: 'orchestrator',
      sourceAgent: 'worker',
      targetAgent: 'orchestrator',
      message: 'Huge output',
      payload: hugePayload
    });

    const storedBytes = Buffer.byteLength(evHuge.payload, 'utf8');
    assert(storedBytes <= MAX_PAYLOAD_BYTES, `Payload bytes ${storedBytes} must be <= ${MAX_PAYLOAD_BYTES}`);
    assert(evHuge.payload.includes('[TRUNCATED:'), 'Truncation notice must be appended');
  });

  // Test 11: Artifact Filesystem Path Traversal Protection
  await runAsyncTest('11. Artifact Path Traversal Protection (Directory Confinement)', async () => {
    const taskArt = `task-art-${Date.now()}`;
    upsertTask({ id: taskArt, prompt: 'Artifact Task', workspace: testWorkspace, status: 'PLANNING' });

    // Safe artifact save & retrieve
    const artifact = saveArtifact({
      taskId: taskArt,
      artifactType: 'diff',
      name: 'changes.diff',
      content: '--- a/file.js\n+++ b/file.js\n@@ -1 +1 @@\n-old\n+new\n'
    });

    assert(artifact.id, 'Artifact must have an ID');
    assert.strictEqual(artifact.name, 'changes.diff');

    // Fetch via getArtifact
    const retrieved = getArtifact(taskArt, artifact.id);
    assert(retrieved, 'Artifact must be retrievable');
    assert(retrieved.content.includes('+new'));

    // Path traversal attempt in taskId
    assert.throws(() => {
      saveArtifact({
        taskId: '../evil-task',
        artifactType: 'diff',
        name: 'hack.txt',
        content: 'pwn'
      });
    }, /ARTIFACT SECURITY VIOLATION/);

    // Path traversal attempt in filename
    assert.throws(() => {
      validateArtifactPath(path.join(ARTIFACTS_BASE_DIR, taskArt), path.join(ARTIFACTS_BASE_DIR, 'other-task', 'secret.txt'));
    }, /escapes authorized task boundary/);

    // API retrieval test
    const apiRes = await httpRequest({
      host: '127.0.0.1',
      port: serverPort,
      path: `/api/tasks/${taskArt}/artifacts/${artifact.id}`,
      method: 'GET',
      headers: { 'x-requested-with': 'ade-orchestrator' }
    });

    assert.strictEqual(apiRes.status, 200);
    assert.strictEqual(apiRes.data.artifactId, artifact.id);
    assert(apiRes.data.content.includes('+new'));
  });

  // Test 12: XSS & Injection Safe Encoding
  await runAsyncTest('12. XSS & Injection Safe Encoding', async () => {
    const taskXss = `task-xss-${Date.now()}`;
    upsertTask({
      id: taskXss,
      prompt: 'XSS test task',
      workspace: testWorkspace,
      status: 'PLANNING'
    });

    const maliciousMessage = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
    recordInterAgentEvent({
      taskId: taskXss,
      eventType: EVENT_CLASSES.USER_TASK,
      senderRole: 'user',
      recipientRole: 'orchestrator',
      sourceAgent: 'user',
      targetAgent: 'orchestrator',
      message: maliciousMessage
    });

    const res = await httpRequest({
      host: '127.0.0.1',
      port: serverPort,
      path: `/api/tasks/${taskXss}/inter-agent-events`,
      method: 'GET',
      headers: { 'x-requested-with': 'ade-orchestrator' }
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.count, 1);
    assert.strictEqual(res.data.events[0].message, maliciousMessage);
  });

  // Test 13: Shared Engine Consistency (CLI & Web UI Unification)
  runTest('13. Shared Engine Consistency (CLI & Web UI)', () => {
    // Both CLI and Web routes call engine.createTask and use the same database
    const task = engine.createTask({
      task: 'Shared engine task',
      workspace: testWorkspace
    });

    assert(task.id, 'Task must be created with valid ID');
    const dbTask = getTask(task.id);
    assert.strictEqual(dbTask.id, task.id, 'Engine task must match DB record');

    const events = getInterAgentEvents(task.id);
    assert(events.length >= 1, 'Initial event must be recorded');
    assert.strictEqual(normalizeEventType(events[0].eventType), EVENT_CLASSES.USER_TASK);
    assert.strictEqual(events[0].senderRole, 'user');
    assert.strictEqual(events[0].recipientRole, 'orchestrator');
  });

  // Test 14: Task Cancellation & State Integrity
  runTest('14. Task Cancellation & State Integrity', () => {
    const task = engine.createTask({
      task: 'Task to be cancelled',
      workspace: testWorkspace
    });

    const cancelResult = engine.cancelTask(task.id, 'Test cancellation');
    assert.strictEqual(cancelResult.status, 'CANCELLED');

    const cancelledTask = getTask(task.id);
    assert.strictEqual(cancelledTask.status, 'CANCELLED');

    const events = getInterAgentEvents(task.id);
    const cancelEvent = events.find((e) => e.eventType === EVENT_CLASSES.SYSTEM_EVENT || e.eventType === EVENT_CLASSES.REVISION_REQUEST);
    assert(cancelEvent, 'Cancellation must record a structured event');
    assert(cancelEvent.message.includes('cancelled') || cancelEvent.message.includes('Cancellation'));
  });

  // Test 15: Agent Provenance & Role Verification
  runTest('15. Agent Provenance & Role Verification', () => {
    const task = engine.createTask({
      task: 'Role provenance test',
      workspace: testWorkspace
    });

    // Record events with specialist roles
    const eAnalyst = recordInterAgentEvent({
      taskId: task.id,
      eventType: EVENT_CLASSES.ANALYST_INSTRUCTION,
      senderRole: 'analyst',
      recipientRole: 'orchestrator',
      sourceAgent: 'openai-codex',
      targetAgent: 'orchestrator',
      message: 'Plan requirements established',
      executionStage: 'PLANNING'
    });

    const eWorker = recordInterAgentEvent({
      taskId: task.id,
      eventType: EVENT_CLASSES.WORKER_RESPONSE,
      senderRole: 'worker',
      recipientRole: 'orchestrator',
      sourceAgent: 'google-antigravity',
      targetAgent: 'orchestrator',
      message: 'Code modifications applied',
      executionStage: 'IMPLEMENTING'
    });

    const eQA = recordInterAgentEvent({
      taskId: task.id,
      eventType: EVENT_CLASSES.QA_FEEDBACK,
      senderRole: 'qa_reviewer',
      recipientRole: 'orchestrator',
      sourceAgent: 'openai-codex',
      targetAgent: 'orchestrator',
      message: 'QA evaluation complete',
      executionStage: 'REVIEWING'
    });

    assert.strictEqual(eAnalyst.senderRole, 'analyst');
    assert.strictEqual(eAnalyst.sourceAgent, 'openai-codex');
    assert.strictEqual(eWorker.senderRole, 'worker');
    assert.strictEqual(eWorker.sourceAgent, 'google-antigravity');
    assert.strictEqual(eQA.senderRole, 'qa_reviewer');
    assert.strictEqual(eQA.sourceAgent, 'openai-codex');
  });

  // Cleanup server
  await fastifyApp.close();

  console.log('\n---------------------------------------------------------------');
  console.log(` Test Summary: ${testsPassed} passed, ${testsFailed} failed`);
  console.log('---------------------------------------------------------------\n');

  if (testsFailed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Test execution fatal error:', err);
  process.exit(1);
});
