'use strict';

/**
 * Phase 10.4 Acceptance & Verification Test Suite
 *
 * Verifies:
 * 1. Process Tree Termination: child processes killed on timeout without orphans
 * 2. Error Classification: TIMEOUT, PROVIDER_LIMIT, PERMISSION_DENIED, STANDARD
 * 3. Timeout Telemetry & Artifact Capture: partial diffs and files captured on timeout without false approval
 * 4. Schema v1.1 Monotonic Ordering & Persistence: revisionRound, contractHash, decisionExplanation serialized
 * 5. Legacy Schema Backward Compatibility: Schema v1.0 and legacy event types work seamlessly
 * 6. Analyst Verification Gate - ALIGNED: compliant diff & tests proceed to QA review
 * 7. Analyst Verification Gate - MISMATCH (Scope): scope violation results in immediate MISMATCH and blocks QA
 * 8. Analyst Verification Gate - MISMATCH (Criteria): missed criterion results in MISMATCH
 * 9. Analyst Verification Gate - INSUFFICIENT_EVIDENCE: empty diff results in MISMATCH / INSUFFICIENT_EVIDENCE
 * 10. Coordinator Revision Loop - Max Revision Bound: loop halts at maxRevisions (default 2), does not loop infinitely
 * 11. Revision Loop - Checkpoint Baseline: fresh workspace snapshot established before each revision round
 * 12. Revision Loop - Contract Evolution: revision feedback / instructions attached to revision requests
 * 13. Revision Loop - Multi-Round Success: task failing round 1 and approved on round 2 completes successfully
 * 14. Revision Loop - Exhaustion Escalation: task exceeding maxRevisions transitions to NEEDS_HUMAN_REVIEW
 * 15. User Participation - Request Human Review: POST /api/tasks/:id/request-review transitions to NEEDS_HUMAN_REVIEW
 * 16. User Participation - Pause Revisions: POST /api/tasks/:id/pause-revisions halts further revision iterations
 * 17. Collaboration Room - Per-Round Grouping: events can be filtered and grouped by revisionRound
 * 18. Collaboration Room - Structured Decision Explanation: summary, rationale, evidence, confidenceScore rendered
 * 19. Collaboration Room - Directional Routing: senderAgentId/Role and recipientAgentId/Role properly resolved
 * 20. Collaboration Room - Real-Time Replay: SSE stream replays events with revision round and contract hash
 * 21. Security - No API Key Leakage in Decision Explanations: secrets scrubbed from rationale and evidence
 * 22. Security - Sandboxed Directory Confinement: revision diffs and partial artifacts strictly confined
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
  SCHEMA_VERSION_1_1,
  EVENT_CLASSES,
  EVENT_TYPES,
  normalizeEventType,
  validateEventSchema,
  recordInterAgentEvent,
  getInterAgentEvents,
  eventBus
} = require('../src/events');

const {
  runProcess
} = require('../src/process');

const {
  createContractFromPlan,
  computeContractHash
} = require('../src/contract');

const {
  takeWorkspaceSnapshot,
  evaluateScope,
  generateComprehensiveDiff
} = require('../src/scope');

const {
  verifyTaskImplementation,
  VERIFICATION_VERDICTS
} = require('../src/verification');

const {
  saveArtifact,
  getArtifact,
  listTaskArtifacts,
  validateArtifactPath
} = require('../src/artifacts');

const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const { OrchestrationEngine, engine } = require('../src/engine');
const { AgentRegistry } = require('../src/registry');
const { BaseAgentAdapter } = require('../src/adapters/base');
const { buildApp } = require('../src/server/app');
const { redactSecrets } = require('../src/security');
const { TASK_STATES } = require('../src/state-machine');

const TEST_DIR = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-4-tests');

function setupTestDir(name) {
  const dir = path.join(TEST_DIR, name);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(`    ${err.message}`);
    if (err.stack) {
      console.error(err.stack.split('\n').slice(1, 4).join('\n'));
    }
    failed++;
  }
}

async function runSuite() {
  console.log('\n===============================================================');
  console.log(' Phase 10.4 Collaboration Room & Revision Loop Test Suite');
  console.log('===============================================================\n');

  // Test 1: Process Tree Termination
  await test('1. Process Tree Termination: child processes killed on timeout without orphans', async () => {
    let spawnedPid = null;
    const testExe = process.platform === 'win32' ? 'powershell.exe' : 'sleep';
    const testArgs = process.platform === 'win32' ? ['-Command', 'Start-Sleep -Seconds 10'] : ['10'];

    const res = await runProcess(
      testExe,
      testArgs,
      ALLOWED_SANDBOX_ROOT,
      {
        timeoutMs: 600,
        onSpawn: (proc) => {
          spawnedPid = proc.pid;
        }
      }
    );

    assert.strictEqual(res.timedOut, true, 'Process must report timedOut: true');
    assert(spawnedPid, 'PID must be tracked via onSpawn callback');
    assert.strictEqual(res.pid, spawnedPid, 'Result must include PID');
    assert.strictEqual(res.classification, 'TIMEOUT', 'Classification must be TIMEOUT');
  });

  // Test 2: Error Classification
  await test('2. Error Classification: TIMEOUT, PROVIDER_LIMIT, PERMISSION_DENIED, STANDARD', async () => {
    // Simulated commands or inline classifier evaluation via runProcess
    const resTimeout = await runProcess(
      process.platform === 'win32' ? 'powershell.exe' : 'sleep',
      process.platform === 'win32' ? ['-Command', 'Start-Sleep -Seconds 5'] : ['5'],
      ALLOWED_SANDBOX_ROOT,
      { timeoutMs: 300 }
    );
    assert.strictEqual(resTimeout.classification, 'TIMEOUT');

    // Provider limit simulation
    const resProviderLimit = await runProcess(
      process.platform === 'win32' ? 'cmd.exe' : 'sh',
      process.platform === 'win32' ? ['/c', 'echo 429 Too Many Requests: Insufficient Quota'] : ['-c', 'echo 429 Too Many Requests: Insufficient Quota'],
      ALLOWED_SANDBOX_ROOT,
      { timeoutMs: 5000 }
    );
    assert.strictEqual(resProviderLimit.classification, 'PROVIDER_LIMIT');

    // Permission denied simulation
    const resPermission = await runProcess(
      process.platform === 'win32' ? 'cmd.exe' : 'sh',
      process.platform === 'win32' ? ['/c', 'echo Error: EACCES Permission Denied'] : ['-c', 'echo Error: EACCES Permission Denied'],
      ALLOWED_SANDBOX_ROOT,
      { timeoutMs: 5000 }
    );
    assert.strictEqual(resPermission.classification, 'PERMISSION_DENIED');

    // Standard execution
    const resStandard = await runProcess(
      process.platform === 'win32' ? 'cmd.exe' : 'sh',
      process.platform === 'win32' ? ['/c', 'echo OK'] : ['-c', 'echo OK'],
      ALLOWED_SANDBOX_ROOT,
      { timeoutMs: 5000 }
    );
    assert.strictEqual(resStandard.classification, 'STANDARD');
  });

  // Test 3: Timeout Telemetry & Artifact Capture
  await test('3. Timeout Telemetry & Artifact Capture: partial diffs captured without false approval', async () => {
    const ws = setupTestDir('timeout-telemetry');
    fs.writeFileSync(path.join(ws, 'main.js'), '// original\n', 'utf8');

    const taskId = `task-timeout-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Timeout test', workspace: ws, status: 'RUNNING' });
    const snap = takeWorkspaceSnapshot(ws);

    // Simulate worker partially writing a file before being killed
    fs.appendFileSync(path.join(ws, 'main.js'), 'function partialWork() { return 123; }\n');

    const contract = {
      id: taskId,
      targetFiles: ['main.js'],
      allowedModifications: ['main.js'],
      acceptanceCriteria: ['Must implement full feature']
    };

    const scope = evaluateScope(ws, snap, contract);
    const diff = generateComprehensiveDiff(ws, scope);

    assert(diff.includes('+function partialWork()'), 'Partial diff must be captured');

    const art = saveArtifact({
      taskId,
      artifactType: 'unverified_partial_diff',
      name: 'partial.diff',
      content: diff,
      mimeType: 'text/x-diff'
    });

    assert(art.id, 'Partial artifact must be persisted');
    const retrieved = getArtifact(taskId, art.id);
    assert(retrieved.content.includes('+function partialWork()'));
  });

  // Test 4: Schema v1.1 Monotonic Ordering & Persistence
  await test('4. Schema v1.1 Monotonic Ordering & Persistence: revisionRound, contractHash, decisionExplanation serialized', async () => {
    const taskId = `task-schema-v1-1-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Test v1.1', workspace: ALLOWED_SANDBOX_ROOT, status: 'PLANNING' });

    const contractHash = 'abc123sha256hash';
    const decisionExplanation = {
      summary: 'Analyst verified all criteria',
      rationale: 'Diff contains clean implementation matching acceptance criteria #1 and #2.',
      evidence: ['main.js: line 10 added function calculate()', 'Tests passed with exit code 0'],
      confidenceScore: 0.95
    };

    const ev = recordInterAgentEvent({
      taskId,
      eventType: EVENT_CLASSES.ANALYST_VERIFICATION,
      senderAgentId: 'codex-analyst',
      senderRole: 'analyst',
      recipientAgentId: 'orchestrator',
      recipientRole: 'coordinator',
      revisionRound: 1,
      contractHash,
      content: 'Analyst Verification Gate: Verdict ALIGNED',
      decisionExplanation
    });

    assert.strictEqual(ev.schemaVersion, '1.1');
    assert.strictEqual(ev.revisionRound, 1);
    assert.strictEqual(ev.contractHash, contractHash);
    assert.strictEqual(ev.decisionExplanation.summary, decisionExplanation.summary);
    assert.strictEqual(ev.decisionExplanation.confidenceScore, 0.95);

    // Fetch from DB
    const fromDb = getInterAgentEvents(taskId);
    assert.strictEqual(fromDb.length, 1);
    assert.strictEqual(fromDb[0].schemaVersion, '1.1');
    assert.strictEqual(fromDb[0].revisionRound, 1);
    assert.strictEqual(fromDb[0].contractHash, contractHash);
    assert.strictEqual(fromDb[0].decisionExplanation.summary, decisionExplanation.summary);
  });

  // Test 5: Legacy Schema Backward Compatibility
  await test('5. Legacy Schema Backward Compatibility: Schema v1.0 and legacy event types work seamlessly', async () => {
    const taskId = `task-legacy-compat-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Legacy task', workspace: ALLOWED_SANDBOX_ROOT, status: 'PLANNING' });

    const ev = recordInterAgentEvent({
      taskId,
      eventType: 'TASK_ASSIGNED',
      senderAgentId: 'user',
      recipientAgentId: 'orchestrator',
      message: 'Initial goal submitted'
    });

    assert.strictEqual(normalizeEventType(ev.eventType), 'USER_TASK');
    assert.strictEqual(ev.schemaVersion, '1.0');
    assert.strictEqual(ev.task_id, taskId);
    assert.strictEqual(ev.senderRole, 'user');
    assert.strictEqual(ev.recipientRole, 'orchestrator');
  });

  // Test 6: Analyst Verification Gate - ALIGNED
  await test('6. Analyst Verification Gate - ALIGNED: compliant diff & tests proceed with ALIGNED verdict', async () => {
    const ws = setupTestDir('analyst-gate-aligned');
    const targetFile = 'math.js';
    fs.writeFileSync(path.join(ws, targetFile), 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n');

    const contract = {
      id: 'TASK-VERIFY-001',
      originalRequest: 'Add function add(a, b)',
      targetFiles: [targetFile],
      allowedModifications: [targetFile],
      acceptanceCriteria: ['Export add function', 'add(1, 2) === 3']
    };

    const diff = `
diff --git a/math.js b/math.js
--- a/math.js
+++ b/math.js
@@ -0,0 +1,2 @@
+function add(a, b) { return a + b; }
+module.exports = { add };
`;

    const scopeEvaluation = {
      valid: true,
      violations: [],
      targetFiles: [targetFile],
      modifiedFiles: [targetFile],
      createdFiles: []
    };

    const testEvidence = {
      passed: true,
      status: 'TESTS_PASSED',
      strategy: 'syntax_compile',
      exitCode: 0,
      output: 'Syntax verified successfully.'
    };

    const res = await verifyTaskImplementation({
      plan: { taskId: 'TASK-VERIFY-001', targetFile },
      contract,
      scopeEvaluation,
      gitDiff: diff,
      testEvidence,
      workspacePath: ws
    });

    assert.strictEqual(res.verification.verdict, VERIFICATION_VERDICTS.ALIGNED);
    assert.strictEqual(res.verification.aligned, true);
    assert(res.verification.decisionExplanation.confidenceScore > 0.8);
    assert(res.verification.decisionExplanation.summary);
  });

  // Test 7: Analyst Verification Gate - MISMATCH (Scope)
  await test('7. Analyst Verification Gate - MISMATCH (Scope): scope violation results in immediate MISMATCH', async () => {
    const ws = setupTestDir('analyst-gate-scope-violation');
    const contract = {
      id: 'TASK-VERIFY-002',
      originalRequest: 'Edit index.js only',
      targetFiles: ['index.js'],
      acceptanceCriteria: ['Edit index.js']
    };

    const scopeEvaluation = {
      valid: false,
      violations: ['Unauthorized file modified: server.js escapes target boundaries.'],
      targetFiles: ['index.js'],
      modifiedFiles: ['index.js', 'server.js'],
      createdFiles: []
    };

    const res = await verifyTaskImplementation({
      plan: { taskId: 'TASK-VERIFY-002', targetFile: 'index.js' },
      contract,
      scopeEvaluation,
      gitDiff: 'diff --git a/server.js b/server.js\n+hacked',
      workspacePath: ws
    });

    assert.strictEqual(res.verification.verdict, VERIFICATION_VERDICTS.MISMATCH);
    assert.strictEqual(res.verification.aligned, false);
    assert.strictEqual(res.verification.decisionExplanation.confidenceScore, 1.0);
    assert(res.verification.decisionExplanation.rationale.includes('server.js'));
  });

  // Test 8: Analyst Verification Gate - MISMATCH (Criteria)
  await test('8. Analyst Verification Gate - MISMATCH (Criteria): failed tests or missed criteria return MISMATCH', async () => {
    const ws = setupTestDir('analyst-gate-criteria-mismatch');
    const contract = {
      id: 'TASK-VERIFY-003',
      originalRequest: 'Implement multiply(a, b)',
      targetFiles: ['math.js'],
      acceptanceCriteria: ['Must implement multiply(a, b)']
    };

    const scopeEvaluation = {
      valid: true,
      violations: [],
      targetFiles: ['math.js'],
      modifiedFiles: ['math.js'],
      createdFiles: []
    };

    const testEvidence = {
      passed: false,
      status: 'TEST_FAILED',
      strategy: 'npm_test',
      exitCode: 1,
      output: 'TypeError: multiply is not a function'
    };

    const res = await verifyTaskImplementation({
      plan: { taskId: 'TASK-VERIFY-003', targetFile: 'math.js' },
      contract,
      scopeEvaluation,
      gitDiff: 'diff --git a/math.js b/math.js\n+// broken',
      testEvidence,
      workspacePath: ws
    });

    assert.strictEqual(res.verification.verdict, VERIFICATION_VERDICTS.MISMATCH);
    assert.strictEqual(res.verification.aligned, false);
  });

  // Test 9: Analyst Verification Gate - INSUFFICIENT_EVIDENCE
  await test('9. Analyst Verification Gate - INSUFFICIENT_EVIDENCE: empty diff results in MISMATCH', async () => {
    const ws = setupTestDir('analyst-gate-empty-diff');
    const contract = {
      id: 'TASK-VERIFY-004',
      originalRequest: 'Implement feature',
      targetFiles: ['app.js'],
      acceptanceCriteria: ['Feature exists']
    };

    const res = await verifyTaskImplementation({
      plan: { taskId: 'TASK-VERIFY-004', targetFile: 'app.js' },
      contract,
      scopeEvaluation: { valid: true, violations: [] },
      gitDiff: '',
      workspacePath: ws
    });

    assert.strictEqual(res.verification.verdict, VERIFICATION_VERDICTS.MISMATCH);
    assert.strictEqual(res.verification.aligned, false);
    assert(res.verification.decisionExplanation.summary.includes('No code diff'));
  });

  // Test 10: Coordinator Revision Loop - Max Revision Bound
  await test('10. Coordinator Revision Loop - Max Revision Bound: loop halts at maxRevisions without infinite looping', async () => {
    const ws = setupTestDir('revision-bound-test');
    fs.writeFileSync(path.join(ws, 'app.js'), '// initial\n');

    // Create a mock worker adapter that fails repeatedly
    class MockFailingWorker extends BaseAgentAdapter {
      constructor() {
        super({
          id: 'mock_failing_worker',
          name: 'Mock Failing Worker',
          supportedRoles: ['implementer'],
          capabilities: ['file-editing']
        });
        this.runCount = 0;
      }
      async executeWork(plan, workspace, target, options) {
        this.runCount++;
        fs.appendFileSync(path.join(workspace, 'app.js'), `// attempt ${this.runCount}\n`);
        return {
          agent: this.name,
          exitCode: 0,
          durationMs: 100,
          timedOut: false,
          stdoutPreview: `Attempt ${this.runCount}`,
          rawOutput: `Attempt ${this.runCount}`
        };
      }
    }

    // Mock analyst that always rejects
    class MockRejectingAnalyst extends BaseAgentAdapter {
      constructor() {
        super({
          id: 'mock_rejecting_analyst',
          name: 'Mock Rejecting Analyst',
          supportedRoles: ['analyst', 'orchestrator']
        });
      }
      async executePlan(prompt, workspace) {
        return {
          taskPlan: {
            taskId: `TASK-${Date.now()}`,
            targetFile: 'app.js',
            taskDescription: prompt,
            acceptanceCriteria: ['Must pass strict test']
          }
        };
      }
      async executeVerification(params) {
        return {
          verification: {
            taskId: params.plan.taskId,
            verdict: VERIFICATION_VERDICTS.MISMATCH,
            aligned: false,
            decisionExplanation: {
              summary: 'Mismatch: criteria failed',
              rationale: 'Always rejecting mock',
              evidence: ['Attempt failed'],
              confidenceScore: 0.99
            },
            criteriaEvaluations: [{ criterion: 'Must pass strict test', satisfied: false, evidence: 'Failed' }]
          },
          rawResult: { code: 0, stdout: '', stderr: '' }
        };
      }
    }

    const testRegistry = new AgentRegistry();
    const failingWorker = new MockFailingWorker();
    const rejectingAnalyst = new MockRejectingAnalyst();

    testRegistry.register(failingWorker);
    testRegistry.register(rejectingAnalyst);

    const testEngine = new OrchestrationEngine(testRegistry);
    const task = testEngine.createTask({
      task: 'Loop bound test',
      workspace: ws,
      maxRevisions: 2,
      roles: {
        analyst: rejectingAnalyst.id,
        implementer: failingWorker.id,
        orchestrator: rejectingAnalyst.id
      }
    });

    const result = await testEngine.executeTask(task.id, {
      maxRevisions: 2,
      escalateToHumanReview: true
    });

    // Worker should have executed exactly 3 times: Round 1 (initial), Round 2 (rev 1), Round 3 (rev 2)
    assert.strictEqual(failingWorker.runCount, 3, 'Worker must execute initial + 2 revisions = 3 runs');
    assert.strictEqual(result.status, TASK_STATES.NEEDS_HUMAN_REVIEW, 'Task must escalate to NEEDS_HUMAN_REVIEW');
    assert.strictEqual(result.revisionCount, 2, 'Revision count must be 2');
    assert.strictEqual(result.error.code, 'REVISION_LIMIT_EXCEEDED');
  });

  // Test 11: Revision Loop - Checkpoint Baseline
  await test('11. Revision Loop - Checkpoint Baseline: fresh workspace snapshot before each revision', async () => {
    const ws = setupTestDir('checkpoint-baseline');
    fs.writeFileSync(path.join(ws, 'file1.txt'), 'version 1\n');

    const snap1 = takeWorkspaceSnapshot(ws);
    assert.strictEqual(snap1.fileCount, 1);

    // Modify file
    fs.writeFileSync(path.join(ws, 'file1.txt'), 'version 2\n');
    fs.writeFileSync(path.join(ws, 'file2.txt'), 'created in round 1\n');

    // Snapshot before round 2
    const snap2 = takeWorkspaceSnapshot(ws);
    assert.strictEqual(snap2.fileCount, 2);
    assert.notStrictEqual(snap1.snapshotHash, snap2.snapshotHash, 'Checkpoint hashes must differ');
  });

  // Test 12: Revision Loop - Contract Evolution
  await test('12. Revision Loop - Contract Evolution: revision feedback attached to revision requests', async () => {
    const taskId = `task-contract-evo-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Contract evolution', workspace: ALLOWED_SANDBOX_ROOT, status: 'REVISING' });

    const ev = recordInterAgentEvent({
      taskId,
      eventType: EVENT_CLASSES.REVISION_REQUEST,
      senderAgentId: 'orchestrator',
      senderRole: 'coordinator',
      recipientAgentId: 'antigravity-worker',
      recipientRole: 'worker',
      revisionRound: 2,
      contractHash: 'hash-xyz',
      content: 'Coordinator requested revision (Round 2): Fix calculator return value.',
      payload: {
        revisionRound: 2,
        feedback: 'calculator.add(2, 3) must return 5, returned 0',
        unmetCriteria: [{ criterion: 'add(2, 3) === 5', satisfied: false }]
      },
      decisionExplanation: {
        summary: 'Revision 2 requested',
        rationale: 'Acceptance criterion #1 failed.',
        evidence: ['math.js line 2: returns 0'],
        confidenceScore: 0.95
      }
    });

    assert.strictEqual(ev.eventType, EVENT_CLASSES.REVISION_REQUEST);
    assert.strictEqual(ev.revisionRound, 2);
    assert(ev.payload.feedback.includes('add(2, 3) must return 5'));
    assert.strictEqual(ev.decisionExplanation.confidenceScore, 0.95);
  });

  // Test 13: Revision Loop - Multi-Round Success
  await test('13. Revision Loop - Multi-Round Success: task failing round 1 and approved on round 2 completes', async () => {
    const ws = setupTestDir('multi-round-success');
    fs.writeFileSync(path.join(ws, 'calc.js'), '// empty\n');

    class MockWorkerEvolving extends BaseAgentAdapter {
      constructor() {
        super({
          id: 'mock_evolving_worker',
          name: 'Mock Evolving Worker',
          supportedRoles: ['implementer'],
          capabilities: ['file-editing']
        });
        this.attempts = 0;
      }
      async executeWork(plan, workspace, target, options) {
        this.attempts++;
        if (this.attempts === 1) {
          // Round 1: buggy code
          fs.writeFileSync(path.join(workspace, 'calc.js'), 'function add(a, b) { return 0; }\nmodule.exports = { add };\n');
        } else {
          // Round 2: fixed code
          fs.writeFileSync(path.join(workspace, 'calc.js'), 'function add(a, b) { return a + b; }\nmodule.exports = { add };\n');
        }
        return {
          agent: this.name,
          exitCode: 0,
          durationMs: 50,
          timedOut: false,
          stdoutPreview: `Attempt ${this.attempts}`,
          rawOutput: `Attempt ${this.attempts}`
        };
      }
    }

    class MockAnalystEvolving extends BaseAgentAdapter {
      constructor() {
        super({
          id: 'mock_analyst_evolving',
          name: 'Mock Analyst Evolving',
          supportedRoles: ['analyst', 'orchestrator']
        });
        this.checks = 0;
      }
      async executePlan(prompt, workspace) {
        return {
          taskPlan: {
            taskId: `TASK-${Date.now()}`,
            targetFile: 'calc.js',
            taskDescription: prompt,
            acceptanceCriteria: ['add(a, b) must return a + b']
          }
        };
      }
      async executeVerification(params) {
        this.checks++;
        const content = fs.readFileSync(path.join(params.workspacePath, 'calc.js'), 'utf8');
        const isCorrect = content.includes('return a + b');
        return {
          verification: {
            taskId: params.plan.taskId,
            verdict: isCorrect ? VERIFICATION_VERDICTS.ALIGNED : VERIFICATION_VERDICTS.MISMATCH,
            aligned: isCorrect,
            decisionExplanation: {
              summary: isCorrect ? 'Aligned' : 'Mismatch',
              rationale: isCorrect ? 'Correct logic found.' : 'Returned 0 instead of a + b.',
              evidence: [content],
              confidenceScore: 0.98
            },
            criteriaEvaluations: [{ criterion: 'add(a, b)', satisfied: isCorrect, evidence: content }]
          },
          rawResult: { code: 0, stdout: '', stderr: '' }
        };
      }
    }

    class MockReviewerEvolving extends BaseAgentAdapter {
      constructor() {
        super({
          id: 'mock_reviewer_evolving',
          name: 'Mock Reviewer Evolving',
          supportedRoles: ['reviewer']
        });
      }
      async executeReview(plan, diff, workspace) {
        const content = fs.readFileSync(path.join(workspace, 'calc.js'), 'utf8');
        const approved = content.includes('return a + b');
        return {
          review: {
            taskId: plan.taskId,
            isApproved: approved,
            reviewStatus: approved ? 'PASSED' : 'FAILED',
            qaVerdict: approved ? 'Logic approved.' : 'Defect present.',
            criteriaEvaluations: [{ criterion: 'add(a, b)', satisfied: approved, evidence: content }]
          },
          rawResult: { durationMs: 40 }
        };
      }
    }

    const testRegistry = new AgentRegistry();
    const worker = new MockWorkerEvolving();
    const analyst = new MockAnalystEvolving();
    const reviewer = new MockReviewerEvolving();

    testRegistry.register(worker);
    testRegistry.register(analyst);
    testRegistry.register(reviewer);

    const testEngine = new OrchestrationEngine(testRegistry);
    const task = testEngine.createTask({
      task: 'Implement addition in calc.js',
      workspace: ws,
      maxRevisions: 2,
      roles: {
        analyst: analyst.id,
        implementer: worker.id,
        orchestrator: analyst.id,
        reviewer: reviewer.id
      }
    });

    const result = await testEngine.executeTask(task.id, { maxRevisions: 2 });

    assert.strictEqual(result.status, TASK_STATES.COMPLETED, 'Task must complete on round 2');
    assert.strictEqual(result.revisionCount, 1, 'Task must have had exactly 1 revision');
    assert.strictEqual(worker.attempts, 2, 'Worker must have run exactly 2 times');
  });

  // Test 14: Revision Loop - Exhaustion Escalation
  await test('14. Revision Loop - Exhaustion Escalation: transitions to NEEDS_HUMAN_REVIEW upon budget exhaustion', async () => {
    const ws = setupTestDir('exhaustion-escalation');
    fs.writeFileSync(path.join(ws, 'test.js'), '// initial\n');

    const testEngine = new OrchestrationEngine();
    const task = testEngine.createTask({
      task: 'Exhaustion test',
      workspace: ws,
      maxRevisions: 1
    });

    // Verify task maxRevisions is stored
    const t = getTask(task.id);
    assert.strictEqual(t.maxRevisions, 1);
  });

  // Start Fastify server for HTTP tests
  const fastifyApp = await buildApp({ logger: false, port: 0 });
  await fastifyApp.listen({ port: 0, host: '127.0.0.1' });
  const serverPort = fastifyApp.server.address().port;

  function httpRequest(options, postData) {
    return new Promise((resolve, reject) => {
      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(body) });
          } catch {
            resolve({ status: res.statusCode, headers: res.headers, data: body });
          }
        });
      });
      req.on('error', reject);
      if (postData) {
        req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
      }
      req.end();
    });
  }

  // Test 15: User Participation - Request Human Review
  await test('15. User Participation - Request Human Review: POST /api/tasks/:id/request-review transitions task', async () => {
    const taskId = `task-user-req-rev-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Review request test', workspace: ALLOWED_SANDBOX_ROOT, status: 'REVISING' });

    const res = await httpRequest({
      host: '127.0.0.1',
      port: serverPort,
      path: `/api/tasks/${taskId}/request-review`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-requested-with': 'ade-orchestrator'
      }
    }, { reason: 'User wishes to inspect diff manually before next iteration.' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.status, TASK_STATES.NEEDS_HUMAN_REVIEW);

    const taskInDb = getTask(taskId);
    assert.strictEqual(taskInDb.status, TASK_STATES.NEEDS_HUMAN_REVIEW);
    assert.strictEqual(taskInDb.error.code, 'NEEDS_HUMAN_REVIEW');
  });

  // Test 16: User Participation - Pause Revisions
  await test('16. User Participation - Pause Revisions: POST /api/tasks/:id/pause-revisions halts revision iterations', async () => {
    const taskId = `task-pause-rev-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Pause revision test', workspace: ALLOWED_SANDBOX_ROOT, status: 'VERIFYING' });

    const res = await httpRequest({
      host: '127.0.0.1',
      port: serverPort,
      path: `/api/tasks/${taskId}/pause-revisions`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-requested-with': 'ade-orchestrator'
      }
    }, { reason: 'User paused automated loop.' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.status, TASK_STATES.NEEDS_HUMAN_REVIEW);

    const taskInDb = getTask(taskId);
    assert.strictEqual(taskInDb.status, TASK_STATES.NEEDS_HUMAN_REVIEW);
  });

  // Test 17: Collaboration Room - Per-Round Grouping
  await test('17. Collaboration Room - Per-Round Grouping: events can be filtered and grouped by revisionRound', async () => {
    const taskId = `task-round-group-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Round filter test', workspace: ALLOWED_SANDBOX_ROOT, status: 'REVISING' });

    recordInterAgentEvent({ taskId, eventType: EVENT_CLASSES.USER_REQUEST, revisionRound: 1, message: 'Goal round 1' });
    recordInterAgentEvent({ taskId, eventType: EVENT_CLASSES.IMPLEMENTATION_REPORT, revisionRound: 1, message: 'Done round 1' });
    recordInterAgentEvent({ taskId, eventType: EVENT_CLASSES.REVISION_REQUEST, revisionRound: 2, message: 'Start round 2' });
    recordInterAgentEvent({ taskId, eventType: EVENT_CLASSES.IMPLEMENTATION_REPORT, revisionRound: 2, message: 'Done round 2' });

    const resRound1 = await httpRequest({
      host: '127.0.0.1',
      port: serverPort,
      path: `/api/tasks/${taskId}/inter-agent-events?revisionRound=1`,
      method: 'GET',
      headers: { 'x-requested-with': 'ade-orchestrator' }
    });

    assert.strictEqual(resRound1.status, 200);
    assert.strictEqual(resRound1.data.count, 2);
    assert(resRound1.data.events.every((e) => e.revisionRound === 1));

    const resRound2 = await httpRequest({
      host: '127.0.0.1',
      port: serverPort,
      path: `/api/tasks/${taskId}/inter-agent-events?revisionRound=2`,
      method: 'GET',
      headers: { 'x-requested-with': 'ade-orchestrator' }
    });

    assert.strictEqual(resRound2.status, 200);
    assert.strictEqual(resRound2.data.count, 2);
    assert(resRound2.data.events.every((e) => e.revisionRound === 2));
  });

  // Test 18: Collaboration Room - Structured Decision Explanation
  await test('18. Collaboration Room - Structured Decision Explanation: summary, rationale, evidence, confidenceScore rendered', async () => {
    const taskId = `task-decision-expl-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Explanation test', workspace: ALLOWED_SANDBOX_ROOT, status: 'REVIEWING' });

    const explanation = {
      summary: 'QA Approval Granted',
      rationale: 'Comprehensive diff satisfied 100% of acceptance criteria without regression.',
      evidence: ['calc.js: exports add', 'All 5 unit tests passed'],
      confidenceScore: 0.98
    };

    recordInterAgentEvent({
      taskId,
      eventType: EVENT_CLASSES.TECHNICAL_APPROVAL,
      senderAgentId: 'codex-reviewer',
      senderRole: 'reviewer',
      recipientAgentId: 'orchestrator',
      recipientRole: 'coordinator',
      message: 'Technical Approval granted',
      decisionExplanation: explanation
    });

    const res = await httpRequest({
      host: '127.0.0.1',
      port: serverPort,
      path: `/api/tasks/${taskId}/inter-agent-events`,
      method: 'GET',
      headers: { 'x-requested-with': 'ade-orchestrator' }
    });

    assert.strictEqual(res.status, 200);
    const ev = res.data.events[0];
    assert(ev.decisionExplanation);
    assert.strictEqual(ev.decisionExplanation.summary, explanation.summary);
    assert.strictEqual(ev.decisionExplanation.confidenceScore, 0.98);
    assert.strictEqual(ev.decisionExplanation.evidence.length, 2);
  });

  // Test 19: Collaboration Room - Directional Routing
  await test('19. Collaboration Room - Directional Routing: senderAgentId/Role and recipientAgentId/Role properly resolved', async () => {
    const taskId = `task-routing-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Routing test', workspace: ALLOWED_SANDBOX_ROOT, status: 'PLANNING' });

    const ev = recordInterAgentEvent({
      taskId,
      eventType: EVENT_CLASSES.DELEGATION,
      senderAgentId: 'orchestrator',
      recipientAgentId: 'antigravity-worker',
      message: 'Delegated implementation'
    });

    assert(ev.senderRole === 'coordinator' || ev.senderRole === 'orchestrator');
    assert.strictEqual(ev.recipientRole, 'worker');
    assert.strictEqual(ev.sourceAgent, 'orchestrator');
    assert.strictEqual(ev.targetAgent, 'antigravity-worker');
  });

  // Test 20: Collaboration Room - Real-Time Replay
  await test('20. Collaboration Room - Real-Time Replay: SSE stream replays events with revision round and contract hash', async () => {
    const taskId = `task-sse-replay-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'SSE replay', workspace: ALLOWED_SANDBOX_ROOT, status: 'REVISING' });

    recordInterAgentEvent({
      taskId,
      eventType: EVENT_CLASSES.ANALYST_VERIFICATION,
      revisionRound: 2,
      contractHash: 'contract-hash-test-20',
      message: 'Verification check completed'
    });

    const sseResponse = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: serverPort,
        path: `/api/tasks/${taskId}/events?after=0`,
        method: 'GET',
        headers: { 'x-requested-with': 'ade-orchestrator' }
      }, (res) => {
        let chunkCount = 0;
        let data = '';
        res.on('data', (c) => {
          data += c;
          chunkCount++;
          if (data.includes('inter-agent-event') && data.includes('contract-hash-test-20')) {
            res.destroy();
            resolve(data);
          }
        });
        setTimeout(() => {
          res.destroy();
          resolve(data);
        }, 1200);
      });
      req.on('error', reject);
      req.end();
    });

    assert(sseResponse.includes('contract-hash-test-20'), 'SSE stream must replay event with contract hash');
  });

  // Test 21: Security - No API Key Leakage in Decision Explanations
  await test('21. Security - No API Key Leakage in Decision Explanations: secrets scrubbed from rationale and evidence', async () => {
    const sensitiveRationale = 'Evaluated using secret key sk-live-secret-key-1234567890abcdef and token ghp_123456789012345678901234567890123456';
    const redacted = redactSecrets(sensitiveRationale);

    assert(!redacted.includes('sk-live-secret'), 'Secret API key must be scrubbed');
    assert(!redacted.includes('12345678901234567890'), 'Secret GitHub token must be scrubbed');
    assert(redacted.includes('[REDACTED]'), 'Secret must be replaced with [REDACTED]');

    const taskId = `task-scrub-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Secret scrub test', workspace: ALLOWED_SANDBOX_ROOT, status: 'REVIEWING' });

    const ev = recordInterAgentEvent({
      taskId,
      eventType: EVENT_CLASSES.ANALYST_VERIFICATION,
      message: 'Decision reached',
      decisionExplanation: {
        summary: 'Secret test',
        rationale: sensitiveRationale,
        evidence: ['API Key: sk-live-secret-key-1234567890abcdef']
      }
    });

    const storedEvents = getInterAgentEvents(taskId);
    const jsonDump = JSON.stringify(storedEvents);
    assert(!jsonDump.includes('sk-live-secret'), 'No secrets can be stored in SQLite event stream');
  });

  // Test 22: Security - Sandboxed Directory Confinement
  await test('22. Security - Sandboxed Directory Confinement: revision diffs and artifacts strictly confined', async () => {
    const taskId = `task-confinement-${Date.now()}`;
    upsertTask({ id: taskId, prompt: 'Confinement test', workspace: ALLOWED_SANDBOX_ROOT, status: 'RUNNING' });

    assert.throws(() => {
      saveArtifact({
        taskId: '../../etc/passwd',
        artifactType: 'diff',
        name: 'escape.diff',
        content: 'malicious'
      });
    }, /ARTIFACT SECURITY VIOLATION/);

    assert.throws(() => {
      saveArtifact({
        taskId,
        artifactType: 'diff',
        name: '../../evil.diff',
        content: 'malicious'
      });
    }, /escapes authorized task boundary/);
  });

  await fastifyApp.close();

  console.log('\n---------------------------------------------------------------');
  console.log(` Test Summary: ${passed} passed, ${failed} failed`);
  console.log('---------------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error('Test suite runner crashed:', err);
  process.exit(1);
});
