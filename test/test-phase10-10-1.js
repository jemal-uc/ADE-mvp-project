/**
 * Phase 10.10.1 Acceptance & Integration Tests
 * Verifies Human Review Controls, Transparent Agent Conversations,
 * Execution Observability, Grounded Test Inquiries, and Double-Click Protection.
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
  addConversationMessage,
  recordHumanDecision,
  addTaskEvent,
  createTaskContinuation,
  getTaskContinuationByToken,
  listTaskContinuations
} = require('../src/db');
const { ConversationService } = require('../src/conversation-service');
const { HumanReviewService } = require('../src/human-review-service');
const { ContinuationCoordinator } = require('../src/continuation-coordinator');

async function runTests() {
  console.log('--- STARTING PHASE 10.10.1 ACCEPTANCE TESTS ---');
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

  const testCases = [
    // ---------------------------------------------------------
    // 1. Unified Timeline Event Stream Reconciliation
    // ---------------------------------------------------------
    {
      name: '1. getUnifiedTimeline reconciles conversation, inter-agent events, task events, and continuations',
      fn: async () => {
        const testTaskId = `TASK-10-10-1-TL-${Date.now()}`;
        const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, 'test-timeline-p10-10-1');
        if (!fs.existsSync(testWorkspace)) {
          fs.mkdirSync(testWorkspace, { recursive: true });
        }

        upsertTask({
          id: testTaskId,
          prompt: 'Test unified timeline integration',
          workspace: testWorkspace,
          status: 'PLANNING',
          projectRoots: { workspaceRoot: testWorkspace, projectRoot: testWorkspace }
        });

        // 1. Add conversation message
        addConversationMessage({
          taskId: testTaskId,
          senderType: 'USER',
          senderRole: 'user',
          messageType: 'QUESTION',
          content: 'What files are in this project?'
        });

        // 2. Add task event
        addTaskEvent(testTaskId, 'PLANNING', 'Analyst began evaluating requirements.');

        // 3. Add human decision
        recordHumanDecision({
          taskId: testTaskId,
          decision: 'REQUEST_REVISION',
          humanDisposition: 'REVISION_REQUESTED',
          message: 'Please add responsive styling.',
          originalVerdict: 'MISMATCH'
        });

        // 4. Add continuation
        createTaskContinuation({
          parentTaskId: testTaskId,
          continuationType: 'REVISION',
          status: 'AWAITING_CONFIRMATION',
          scopedPlan: {
            parentTaskId: testTaskId,
            projectRoot: testWorkspace,
            targetFiles: ['app.css'],
            userInstructions: 'Fix responsive styles'
          }
        });

        const convService = new ConversationService();
        const timelineResult = convService.getUnifiedTimeline(testTaskId);

        assert.ok(timelineResult.count >= 4, 'Timeline contains all event sources');
        const sources = timelineResult.timeline.map(t => t.source);
        assert.ok(sources.includes('conversation'), 'Includes conversation messages');
        assert.ok(sources.includes('task_event'), 'Includes task events');
        assert.ok(sources.includes('human_decision'), 'Includes human decisions');
        assert.ok(sources.includes('continuation'), 'Includes continuation entries');

        // Verify chronological monotonicity
        for (let i = 1; i < timelineResult.timeline.length; i++) {
          const tPrev = new Date(timelineResult.timeline[i - 1].timestamp).getTime();
          const tCurr = new Date(timelineResult.timeline[i].timestamp).getTime();
          assert.ok(tCurr >= tPrev, 'Timeline is monotonically ordered');
        }
      }
    },

    // ---------------------------------------------------------
    // 2. Grounded Test Inquiry Answering
    // ---------------------------------------------------------
    {
      name: '2. Grounded test inquiry returns active task, parent task, execution round, and distinguishes audits',
      fn: async () => {
        const testTaskId = `TASK-10-10-1-TEST-${Date.now()}`;
        const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, 'test-inquiry-p10-10-1');
        if (!fs.existsSync(testWorkspace)) {
          fs.mkdirSync(testWorkspace, { recursive: true });
        }

        upsertTask({
          id: testTaskId,
          prompt: 'Task for test inquiry verification',
          workspace: testWorkspace,
          status: 'NEEDS_HUMAN_REVIEW',
          parentTaskId: 'TASK-PARENT-1234',
          revisionCount: 1,
          testResults: {
            command: 'npm run test:unit',
            exitCode: 0,
            passed: true,
            status: 'PASSED',
            output: '12 tests passed, 0 failed.'
          }
        });

        const convService = new ConversationService();
        const answer = await convService.answerQuestion(
          testTaskId,
          'Which tests actually ran?',
          { skipCli: true }
        );

        const content = answer.answer?.content || answer.content;
        assert.ok(content.includes('[VERIFIED]'), 'Uses epistemic tag [VERIFIED]');
        assert.ok(content.includes(testTaskId), 'Cites active task ID');
        assert.ok(content.includes('TASK-PARENT-1234'), 'Cites parent task ID');
        assert.ok(content.includes('npm run test:unit'), 'Cites runner command');
        assert.ok(content.includes('Task Orchestration Automated Tests'), 'Distinguishes task orchestration tests');
        assert.ok(content.includes('Subsequent External Audits'), 'Distinguishes external audits');
      }
    },

    // ---------------------------------------------------------
    // 3. Free-Text Revision Request Routing & Coordinator Reply
    // ---------------------------------------------------------
    {
      name: '3. Natural language revision posts immediate Coordinator acknowledgment and generates AWAITING_CONFIRMATION preview',
      fn: async () => {
        const testTaskId = `TASK-10-10-1-REV-${Date.now()}`;
        const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, 'test-rev-routing');
        if (!fs.existsSync(testWorkspace)) {
          fs.mkdirSync(testWorkspace, { recursive: true });
        }
        fs.writeFileSync(path.join(testWorkspace, 'style.css'), 'body { margin: 0; }');

        upsertTask({
          id: testTaskId,
          prompt: 'Task for revision routing test',
          workspace: testWorkspace,
          status: 'NEEDS_HUMAN_REVIEW',
          contract: {
            description: 'Sample contract',
            targetFiles: ['style.css'],
            acceptanceCriteria: ['Must be responsive']
          },
          projectRoots: { workspaceRoot: testWorkspace, projectRoot: testWorkspace }
        });

        const res = await app.inject({
          method: 'POST',
          url: `/api/tasks/${testTaskId}/conversation/messages`,
          headers: authHeaders,
          payload: {
            message: 'Please adjust the CSS layout to prevent overflow on mobile.'
          }
        });

        assert.strictEqual(res.statusCode, 200);
        const data = res.json();
        assert.strictEqual(data.success, true);
        assert.strictEqual(data.intent.intentType, 'REVISION_REQUEST');
        assert.strictEqual(data.requiresConfirmation, true);
        assert.strictEqual(data.status, 'AWAITING_CONFIRMATION');
        assert.ok(data.continuation, 'Continuation preview generated');
        assert.ok(data.continuation.confirmationToken, 'Confirmation token issued');

        // Check that Coordinator reply was persisted in conversation timeline
        const convService = new ConversationService();
        const timeline = convService.getUnifiedTimeline(testTaskId);
        const coordMsgs = timeline.timeline.filter(m => m.senderRole === 'coordinator');
        assert.ok(coordMsgs.length >= 1, 'Coordinator reply persisted in timeline');
        const coordText = coordMsgs[coordMsgs.length - 1].content;
        assert.ok(coordText.includes('AWAITING_CONFIRMATION'), 'States status is AWAITING_CONFIRMATION');
        assert.ok(coordText.includes('Execution has NOT started yet'), 'States execution has NOT started');
      }
    },

    // ---------------------------------------------------------
    // 4. Double-Click Protection on Continuation Confirmation
    // ---------------------------------------------------------
    {
      name: '4. Continuation confirmation enforces single-use token and prevents duplicate execution',
      fn: async () => {
        const testTaskId = `TASK-10-10-1-DBL-${Date.now()}`;
        const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, 'test-dbl-click');
        if (!fs.existsSync(testWorkspace)) {
          fs.mkdirSync(testWorkspace, { recursive: true });
        }

        upsertTask({
          id: testTaskId,
          prompt: 'Task for double click testing',
          workspace: testWorkspace,
          status: 'NEEDS_HUMAN_REVIEW',
          contract: { targetFiles: ['index.html'] },
          projectRoots: { workspaceRoot: testWorkspace, projectRoot: testWorkspace }
        });

        const coordinator = new ContinuationCoordinator(app.engine);
        const preview = await coordinator.previewRevision(testTaskId, 'Update index.html title');

        // First confirmation succeeds
        const firstConfirm = await app.inject({
          method: 'POST',
          url: `/api/tasks/${testTaskId}/revisions/confirm`,
          headers: authHeaders,
          payload: { token: preview.confirmationToken, async: true }
        });

        assert.strictEqual(firstConfirm.statusCode, 200, 'First confirmation returns 200');
        const firstData = firstConfirm.json();
        assert.ok(firstData.childTaskId, 'Child task created on first call');

        // Second confirmation with same token MUST fail (409 Conflict / not awaiting confirmation)
        const secondConfirm = await app.inject({
          method: 'POST',
          url: `/api/tasks/${testTaskId}/revisions/confirm`,
          headers: authHeaders,
          payload: { token: preview.confirmationToken, async: true }
        });

        assert.strictEqual(secondConfirm.statusCode, 409, 'Reusing token returns 409 Conflict');
        assert.ok(
          secondConfirm.json().message.includes('not awaiting confirmation'),
          'Rejection explicitly explains continuation is not awaiting confirmation'
        );

        // Release mutex lock
        coordinator.lockManager.releaseMutationLock(testWorkspace, preview.continuationId);
      }
    },

    // ---------------------------------------------------------
    // 5. Historical Task TASK-1792220766358-co0z Immutability
    // ---------------------------------------------------------
    {
      name: '5. Historical Task TASK-1792220766358-co0z is intact and technical verdict immutable',
      fn: async () => {
        const task = getTask('TASK-1792220766358-co0z');
        assert.ok(task, 'Historical task exists');
        assert.strictEqual(task.status, 'NEEDS_HUMAN_REVIEW', 'Status remains NEEDS_HUMAN_REVIEW');
        assert.strictEqual(task.analystVerification.verdict, 'MISMATCH', 'Analyst verdict remains MISMATCH');
        assert.strictEqual(task.analystVerification.aligned, false, 'Aligned flag remains false');
      }
    }
  ];

  for (const tc of testCases) {
    try {
      await tc.fn();
      console.log(`[PASS] ${tc.name}`);
      passed++;
    } catch (err) {
      console.error(`[FAIL] ${tc.name}: ${err.message}`);
      console.error(err.stack);
      failed++;
    }
  }

  await app.close();
  console.log(`\nPHASE 10.10.1 TEST SUMMARY: ${passed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
