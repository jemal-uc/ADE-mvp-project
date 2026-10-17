/**
 * Phase 10.10 Acceptance & Integration Tests
 * Verifies Interactive Agent Chat, Human Approval, Task Continuation,
 * Workspace Mutex Concurrency, Intent Routing, and Technical Invariant Preservation.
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
  getOrCreateConversation,
  getConversation,
  addConversationMessage,
  getConversationMessages,
  recordHumanDecision,
  getHumanDecisions,
  createTaskContinuation,
  getTaskContinuationByToken,
  updateTaskContinuation
} = require('../src/db');
const { WorkspaceLockManager } = require('../src/workspace-lock');
const { IntentRouter } = require('../src/intent-router');
const { ConversationService } = require('../src/conversation-service');
const { HumanReviewService } = require('../src/human-review-service');
const { ContinuationCoordinator } = require('../src/continuation-coordinator');

async function runTests() {
  console.log('--- STARTING PHASE 10.10 ACCEPTANCE TESTS ---');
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
    // ---------------------------------------------------------
    // 1. Database Schema & Monotonic Message Sequencing
    // ---------------------------------------------------------
    {
      name: '1. Monotonic message sequencing and idempotency deduplication',
      fn: async () => {
        const testTaskId = `TASK-TEST-SEQ-${Date.now()}`;
        
        // Insert dummy task
        upsertTask({
          id: testTaskId,
          status: 'COMPLETED',
          prompt: 'Test sequencing task',
          workspace: ALLOWED_SANDBOX_ROOT
        });

        const conv = getOrCreateConversation(testTaskId, ALLOWED_SANDBOX_ROOT);
        assert.ok(conv && conv.id, 'Conversation record created');

        // Add message 1
        const msg1 = addConversationMessage({
          taskId: testTaskId,
          conversationId: conv.id,
          senderType: 'USER',
          senderRole: 'user',
          messageType: 'QUESTION',
          content: 'Hello, what was done?',
          idempotencyKey: `${testTaskId}-msg-001`
        });
        assert.strictEqual(msg1.sequenceNumber, 1, 'First message sequenceNumber should be 1');

        // Add message 2
        const msg2 = addConversationMessage({
          taskId: testTaskId,
          conversationId: conv.id,
          senderType: 'AGENT',
          senderRole: 'coordinator',
          messageType: 'ANSWER',
          content: 'I created the initial files.',
          idempotencyKey: `${testTaskId}-msg-002`
        });
        assert.strictEqual(msg2.sequenceNumber, 2, 'Second message sequenceNumber should be 2');

        // Duplicate insert with client-msg-001 must return existing message without creating sequenceNumber 3
        const dup = addConversationMessage({
          taskId: testTaskId,
          conversationId: conv.id,
          senderType: 'USER',
          senderRole: 'user',
          messageType: 'QUESTION',
          content: 'Hello, what was done? (retry)',
          idempotencyKey: `${testTaskId}-msg-001`
        });
        assert.strictEqual(dup.id, msg1.id, 'Duplicate idempotency key returns original message');
        assert.strictEqual(dup.sequenceNumber, 1, 'Duplicate maintains sequenceNumber 1');

        const messages = getConversationMessages(testTaskId);
        assert.strictEqual(messages.length, 2, 'Exactly 2 unique messages exist');
        assert.strictEqual(messages[0].sequenceNumber, 1);
        assert.strictEqual(messages[1].sequenceNumber, 2);
      }
    },

    // ---------------------------------------------------------
    // 2. Intent Routing
    // ---------------------------------------------------------
    {
      name: '2. Deterministic and pattern-based Intent Routing',
      fn: async () => {
        const router = new IntentRouter();

        const q1 = router.classifyIntent('Can you explain why the mobile table failed?');
        assert.strictEqual(q1.intentType, 'QUESTION', 'Question intent classified correctly');
        assert.strictEqual(q1.isReadOnly, true);

        const a1 = router.classifyIntent('LGTM! I approve this result.');
        assert.strictEqual(a1.intentType, 'APPROVAL', 'Approval intent classified correctly');
        assert.strictEqual(a1.requiresConfirmation, true);

        const r1 = router.classifyIntent('Please fix the responsive table overflow at 360px.');
        assert.strictEqual(r1.intentType, 'REVISION_REQUEST', 'Revision request classified correctly');
        assert.strictEqual(r1.requiresConfirmation, true);

        const rej1 = router.classifyIntent('I reject this, please do not proceed.');
        assert.strictEqual(rej1.intentType, 'REJECTION', 'Rejection classified correctly');
        assert.strictEqual(rej1.requiresConfirmation, true);

        const f1 = router.classifyIntent('Now add a new export to CSV feature.');
        assert.strictEqual(f1.intentType, 'FOLLOW_UP_FEATURE', 'Follow up feature classified correctly');
      }
    },

    // ---------------------------------------------------------
    // 3. Grounded Read-Only Q&A with Zero Mutations
    // ---------------------------------------------------------
    {
      name: '3. Grounded Read-Only Q&A with Epistemic Tagging and zero file changes',
      fn: async () => {
        const testTaskId = `TASK-TEST-QA-${Date.now()}`;
        const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, 'test-qa-workspace');
        if (!fs.existsSync(testWorkspace)) {
          fs.mkdirSync(testWorkspace, { recursive: true });
        }
        const canaryFile = path.join(testWorkspace, 'canary.txt');
        fs.writeFileSync(canaryFile, 'CANARY_ORIGINAL_CONTENT', 'utf8');

        upsertTask({
          id: testTaskId,
          status: 'NEEDS_HUMAN_REVIEW',
          prompt: 'Build test app',
          workspace: testWorkspace,
          analystVerification: {
            verdict: 'MISMATCH',
            decisionExplanation: {
              summary: 'Table overflow at 360px viewport',
              rationale: 'Responsive layout requires local scroll container.'
            },
            criteriaEvaluations: [
              { criterion: 'Table responsive at 360px', satisfied: false, evidence: 'Table exceeds screen width' }
            ]
          }
        });

        const convService = new ConversationService();
        const response = await convService.answerQuestion(
          testTaskId,
          'Why does this task require human review and what is the technical verdict?',
          { skipCli: true }
        );

        assert.ok(response && response.content, 'Received coordinator response');
        assert.ok(response.content.includes('[VERIFIED]'), 'Response includes epistemic tag [VERIFIED]');
        assert.ok(response.content.includes('MISMATCH'), 'Response truthfully mentions MISMATCH verdict');

        // Verify zero mutations on workspace
        const canaryAfter = fs.readFileSync(canaryFile, 'utf8');
        assert.strictEqual(canaryAfter, 'CANARY_ORIGINAL_CONTENT', 'Workspace files were not mutated');

        // Verify messages in DB
        const messages = getConversationMessages(testTaskId);
        assert.ok(messages.length >= 2, 'User question and coordinator answer persisted');
        assert.strictEqual(messages[0].senderRole, 'user');
        assert.strictEqual(messages[1].senderRole, 'coordinator');
      }
    },

    // ---------------------------------------------------------
    // 4. Human Approval with Exceptions Preserves Technical Verdict
    // ---------------------------------------------------------
    {
      name: '4. Human Approval with Exceptions updates disposition and preserves technical verdict',
      fn: async () => {
        const testTaskId = `TASK-TEST-APP-${Date.now()}`;
        upsertTask({
          id: testTaskId,
          status: 'NEEDS_HUMAN_REVIEW',
          prompt: 'Finance tracker',
          workspace: ALLOWED_SANDBOX_ROOT,
          analystVerification: {
            verdict: 'MISMATCH',
            decisionExplanation: {
              summary: 'Table horizontal scrollbar missing at 360px',
              rationale: 'Grid min-width constraint needed.'
            }
          }
        });

        const humanReviewService = new HumanReviewService();
        const result = await humanReviewService.approveTask(testTaskId, {
          withExceptions: true,
          exceptions: ['Table horizontal scrollbar missing at 360px'],
          message: 'Acceptable for mobile MVP testing',
          actor: 'HumanLead'
        });

        assert.strictEqual(result.humanDisposition, 'ACCEPTED_WITH_EXCEPTIONS');
        assert.strictEqual(result.technicalVerdict, 'MISMATCH', 'Technical verdict remains MISMATCH');

        // Check database record directly
        const updatedTask = getTask(testTaskId);
        assert.strictEqual(updatedTask.humanDisposition, 'ACCEPTED_WITH_EXCEPTIONS');
        
        // Technical verification must remain untouched
        assert.strictEqual(updatedTask.analystVerification.verdict, 'MISMATCH', 'Analyst verification verdict is immutable');

        // Human decision history preserved
        const decisions = getHumanDecisions(testTaskId);
        assert.strictEqual(decisions.length, 1);
        assert.strictEqual(decisions[0].humanDisposition, 'ACCEPTED_WITH_EXCEPTIONS');
        assert.deepStrictEqual(decisions[0].exceptions, ['Table horizontal scrollbar missing at 360px']);
      }
    },

    // ---------------------------------------------------------
    // 5. Scoped Revision Plan & Confirmation Token Lifecycle
    // ---------------------------------------------------------
    {
      name: '5. Scoped Revision plan preview, confirmation token generation and single-use consumption',
      fn: async () => {
        const testTaskId = `TASK-TEST-REV-${Date.now()}`;
        const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, 'test-rev-workspace');
        if (!fs.existsSync(testWorkspace)) {
          fs.mkdirSync(testWorkspace, { recursive: true });
        }
        fs.writeFileSync(path.join(testWorkspace, 'app.tsx'), '// Existing code', 'utf8');

        upsertTask({
          id: testTaskId,
          status: 'NEEDS_HUMAN_REVIEW',
          prompt: 'Personal Finance Tracker',
          workspace: testWorkspace,
          contract: {
            targetFiles: ['app.tsx']
          }
        });

        const dummyEngine = {
          createTask: (opts) => {
            return { id: opts.taskId, ...opts };
          }
        };

        const coordinator = new ContinuationCoordinator(dummyEngine);
        
        // 1. Generate preview
        const preview = await coordinator.previewRevision(
          testTaskId,
          'Fix responsive table overflow in app.tsx'
        );

        assert.ok(preview.confirmationToken, 'Confirmation token generated');
        assert.strictEqual(preview.reusedProjectRoot, testWorkspace, 'Reuses existing project root');

        // 2. Lookup token
        const cont = getTaskContinuationByToken(preview.confirmationToken);
        assert.ok(cont, 'Continuation record retrieved by token');
        assert.strictEqual(cont.status, 'PENDING_CONFIRMATION');

        // 3. Confirm execution
        const confirmed = await coordinator.confirmRevision(preview.confirmationToken);

        assert.strictEqual(confirmed.status, 'ACTIVE');
        assert.ok(confirmed.childTaskId, 'Spawned linked child task');

        // Verify child task metadata
        const childTask = getTask(confirmed.childTaskId);
        assert.strictEqual(childTask.parentTaskId, testTaskId, 'Child task records parentTaskId');
        assert.strictEqual(childTask.workspace, testWorkspace, 'Child task reuses existing workspace');

        // Verify token is single-use
        await assert.rejects(
          async () => {
            await coordinator.confirmRevision(preview.confirmationToken);
          },
          /not awaiting confirmation/,
          'Reusing consumed token must fail'
        );

        // Clean up lock
        coordinator.lockManager.releaseMutationLock(testWorkspace, confirmed.continuationId);
      }
    },

    // ---------------------------------------------------------
    // 6. Workspace Mutation Mutex Concurrency
    // ---------------------------------------------------------
    {
      name: '6. WorkspaceLockManager enforces single-mutation mutex on canonical Windows path',
      fn: async () => {
        const lockMgr = new WorkspaceLockManager();
        const testPath = 'C:\\Test\\App\\Workspace';
        const testPathAlt = 'c:/test/app/workspace'; // Different casing and separators

        // Task 1 acquires lock
        const lock1 = lockMgr.acquireMutationLock(testPath, 'TASK-001');
        assert.ok(lock1 && lock1.acquiredAt, 'Task 1 acquires lock successfully');
        assert.strictEqual(lockMgr.isMutating(testPath), true);
        assert.strictEqual(lockMgr.getActiveTaskId(testPathAlt), 'TASK-001', 'Case-insensitive canonical resolution works');

        // Task 2 attempts concurrent mutation on same path -> throws 409
        assert.throws(
          () => {
            lockMgr.acquireMutationLock(testPathAlt, 'TASK-002');
          },
          (err) => err.statusCode === 409 && err.code === 'WORKSPACE_LOCKED',
          'Task 2 fails to acquire mutation lock with 409 while Task 1 is active'
        );

        // Task 3 attempts mutation on different path -> succeeds
        const lock3 = lockMgr.acquireMutationLock('C:\\Another\\Path', 'TASK-003');
        assert.ok(lock3 && lock3.acquiredAt, 'Independent path mutation lock succeeds');

        // Task 1 releases lock
        const released1 = lockMgr.releaseMutationLock(testPath, 'TASK-001');
        assert.strictEqual(released1, true, 'Task 1 releases lock');
        assert.strictEqual(lockMgr.isMutating(testPath), false);

        // Now Task 2 can acquire lock
        const lock2 = lockMgr.acquireMutationLock(testPathAlt, 'TASK-002');
        assert.ok(lock2 && lock2.acquiredAt, 'Task 2 acquires lock after Task 1 releases');
        lockMgr.releaseMutationLock(testPathAlt, 'TASK-002');
        lockMgr.releaseMutationLock('C:\\Another\\Path', 'TASK-003');
      }
    },

    // ---------------------------------------------------------
    // 7. Fastify HTTP Endpoints Integration & CSRF / Host Protection
    // ---------------------------------------------------------
    {
      name: '7. Fastify HTTP API endpoints for conversation, human review, and CSRF protection',
      fn: async () => {
        const testTaskId = `TASK-API-${Date.now()}`;
        upsertTask({
          id: testTaskId,
          status: 'NEEDS_HUMAN_REVIEW',
          prompt: 'API test finance tracker',
          workspace: ALLOWED_SANDBOX_ROOT,
          analystVerification: {
            verdict: 'MISMATCH',
            decisionExplanation: {
              summary: 'CSS layout test',
              rationale: 'Needs mobile responsive fix'
            }
          }
        });

        // 1. GET conversation history (empty initially)
        const getRes = await app.inject({
          method: 'GET',
          url: `/api/tasks/${testTaskId}/conversation`,
          headers: authHeaders
        });
        assert.strictEqual(getRes.statusCode, 200);
        const getData = JSON.parse(getRes.payload);
        assert.ok(Array.isArray(getData.timeline));
        assert.strictEqual(getData.timeline.length, 0);

        // 2. Ask question via API
        const askRes = await app.inject({
          method: 'POST',
          url: `/api/tasks/${testTaskId}/ask`,
          headers: authHeaders,
          payload: { question: 'What is the current status?' }
        });
        assert.strictEqual(askRes.statusCode, 200);
        const askData = JSON.parse(askRes.payload);
        assert.ok(askData.response && askData.response.content);
        assert.ok(askData.response.content.includes('[VERIFIED]'));

        // 3. Human Approval via API
        const appRes = await app.inject({
          method: 'POST',
          url: `/api/tasks/${testTaskId}/approve`,
          headers: authHeaders,
          payload: {
            withExceptions: true,
            exceptions: ['CSS layout test'],
            message: 'Approved for internal demo'
          }
        });
        assert.strictEqual(appRes.statusCode, 200);
        const appData = JSON.parse(appRes.payload);
        assert.strictEqual(appData.humanDisposition, 'ACCEPTED_WITH_EXCEPTIONS');
        assert.strictEqual(appData.technicalVerdict, 'MISMATCH', 'Technical verdict remains MISMATCH');

        // 4. CSRF guard blocks mutating requests without CSRF header
        const badCsrfRes = await app.inject({
          method: 'POST',
          url: `/api/tasks/${testTaskId}/approve`,
          headers: {
            host: '127.0.0.1:3098',
            'content-type': 'application/json'
            // Missing x-session-token and x-requested-with
          },
          payload: { withExceptions: false }
        });
        assert.strictEqual(badCsrfRes.statusCode, 403, 'Mutating endpoint rejects missing CSRF headers');

        // 5. Host header guard blocks external host
        const badHostRes = await app.inject({
          method: 'GET',
          url: `/api/tasks/${testTaskId}/conversation`,
          headers: { host: 'evil-attacker.com:3098' }
        });
        assert.strictEqual(badHostRes.statusCode, 403, 'Host guard rejects external host');
      }
    },

    // ---------------------------------------------------------
    // 8. Historical Task Compatibility Protection
    // ---------------------------------------------------------
    {
      name: '8. Historical Task TASK-1792220766358-co0z is intact and technical verdict immutable',
      fn: async () => {
        const histTask = getTask('TASK-1792220766358-co0z');
        if (!histTask) {
          console.log('   (Historical task not found in test DB; skipping historical record check)');
          return;
        }

        assert.strictEqual(histTask.status, 'NEEDS_HUMAN_REVIEW');
        if (histTask.analystVerification) {
          assert.strictEqual(histTask.analystVerification.verdict, 'MISMATCH', 'Historical technical verdict must remain MISMATCH');
        }

        // Ask question on historical task via conversation service (with skipCli: true)
        const convService = new ConversationService();
        const ans = await convService.answerQuestion(
          'TASK-1792220766358-co0z',
          'Why did this task reach NEEDS_HUMAN_REVIEW?',
          { skipCli: true }
        );

        assert.ok(ans && (ans.content || ans.answer?.content));
        const answerText = ans.content || ans.answer?.content;
        assert.ok(answerText.includes('[VERIFIED]') || answerText.includes('[REPORTED]'));

        // Verify historical task record itself was not altered
        const histTaskAfter = getTask('TASK-1792220766358-co0z');
        assert.strictEqual(histTaskAfter.status, 'NEEDS_HUMAN_REVIEW');
        if (histTaskAfter.analystVerification) {
          assert.strictEqual(histTaskAfter.analystVerification.verdict, 'MISMATCH');
        }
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
      if (err.stack) console.error(err.stack);
      failed++;
    }
  }

  await app.close();

  console.log(`\nPHASE 10.10 TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  runTests().catch(err => {
    console.error('Test execution error:', err);
    process.exit(1);
  });
}

module.exports = { runTests };
