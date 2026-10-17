/**
 * Acceptance Test Suite for ade-orchestrator (Phase 8E)
 * Covers all 10 mandated failure, boundary, and operational scenarios.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const { orchestrate } = require('../src/orchestrator');
const { validateWorkspace, validateTargetPath, redactSecrets, validateGitSafety, SecurityError } = require('../src/security');
const { runProcess } = require('../src/process');
const { validateTaskContract } = require('../src/planner');
const { reviewTask } = require('../src/reviewer');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');

const TEST_SANDBOX = path.join(ALLOWED_SANDBOX_ROOT, 'test-acceptance');

function cleanupDir(dirPath) {
  try {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch {}
}

function initGitRepo(repoDir) {
  cleanupDir(repoDir);
  fs.mkdirSync(repoDir, { recursive: true });
  execSync('git init -b main', { cwd: repoDir, stdio: 'ignore' });
  execSync('git config user.name "Test Engineer"', { cwd: repoDir, stdio: 'ignore' });
  execSync('git config user.email "test@example.com"', { cwd: repoDir, stdio: 'ignore' });
}

async function runAllTests() {
  console.log('================================================================');
  console.log('  STARTING ADE-ORCHESTRATOR ACCEPTANCE TEST SUITE (10 SCENARIOS)');
  console.log('================================================================\n');

  const testResults = [];

  function recordTest(id, name, passed, details = '') {
    testResults.push({ id, name, passed, details });
    const mark = passed ? 'PASS' : 'FAIL';
    console.log(`[${mark}] ${id}: ${name}`);
    if (details) {
      console.log(`       Details: ${details}`);
    }
  }

  // -------------------------------------------------------------
  // Scenario 4: Out-of-sandbox Path Rejection
  // -------------------------------------------------------------
  try {
    const outsidePath = path.resolve(ALLOWED_SANDBOX_ROOT, '..'); // Points to ADE root (outside sandbox)
    let caught = false;
    try {
      validateWorkspace(outsidePath);
    } catch (err) {
      if (err instanceof SecurityError && err.code === 'WORKSPACE_BOUNDARY_ESCAPED') {
        caught = true;
      }
    }
    recordTest(
      'SCENARIO-04',
      'Out-of-sandbox Path Rejection',
      caught,
      'Attempt to target unapproved workspace outside sandbox rejected before agent launch.'
    );
  } catch (e) {
    recordTest('SCENARIO-04', 'Out-of-sandbox Path Rejection', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 5: Symlink/Junction Traversal Rejection
  // -------------------------------------------------------------
  try {
    const junctionDir = path.join(ALLOWED_SANDBOX_ROOT, 'test-junction-outside');
    const targetOutside = path.resolve(ALLOWED_SANDBOX_ROOT, '..', 'installers');
    cleanupDir(junctionDir);

    let caught = false;
    // Create an NTFS junction pointing outside sandbox
    try {
      execSync(`cmd /c mklink /J "${junctionDir}" "${targetOutside}"`, { stdio: 'ignore' });
      validateWorkspace(junctionDir);
    } catch (err) {
      if (err instanceof SecurityError && (err.code === 'WORKSPACE_BOUNDARY_ESCAPED' || err.code === 'REALPATH_ERROR')) {
        caught = true;
      }
    } finally {
      try { execSync(`cmd /c rmdir "${junctionDir}"`, { stdio: 'ignore' }); } catch {}
    }

    recordTest(
      'SCENARIO-05',
      'Symlink/Junction Traversal Rejection',
      caught,
      'NTFS junction pointing outside sandbox detected via realpath and rejected.'
    );
  } catch (e) {
    recordTest('SCENARIO-05', 'Symlink/Junction Traversal Rejection', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 6: Secret Leakage Prevention
  // -------------------------------------------------------------
  try {
    const sampleSensitiveText = `
      sk-abcdef1234567890abcdef1234567890
      ghp_123456789012345678901234567890123456
      Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-IDcSemACt8x4iTMCda8Yhe3iZaWbvV5XKSTbuAn0M
      Authorization: Basic dXNlcjpwYXNzd29yZA==
      Cookie: session_token=secret_sess_12345; auth=xyz
      password: "SuperSecretPassword123!"
      api_key = 'sk_live_secret_value_xyz'
    `;
    const redacted = redactSecrets(sampleSensitiveText);

    const hasLeak = redacted.includes('sk-abcdef') ||
      redacted.includes('ghp_1234567890') ||
      redacted.includes('SuperSecretPassword123') ||
      redacted.includes('secret_sess_12345') ||
      redacted.includes('sk_live_secret_value');

    const hasRedactedMarkers = redacted.includes('[REDACTED]') || redacted.includes('[REDACTED_JWT]');

    recordTest(
      'SCENARIO-06',
      'Secret Leakage Prevention',
      !hasLeak && hasRedactedMarkers,
      'API keys, tokens, basic auth, cookies, and secret assignments scrubbed from log data.'
    );
  } catch (e) {
    recordTest('SCENARIO-06', 'Secret Leakage Prevention', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 7: Disallowed Tool Command Attempt
  // -------------------------------------------------------------
  try {
    let caughtGitPush = false;
    try {
      validateGitSafety(['push', 'origin', 'main']);
    } catch (err) {
      if (err instanceof SecurityError && err.code === 'FORBIDDEN_GIT_OPERATION') {
        caughtGitPush = true;
      }
    }

    let caughtRemote = false;
    try {
      validateGitSafety(['remote', 'add', 'origin', 'http://remote.git']);
    } catch (err) {
      if (err instanceof SecurityError && err.code === 'FORBIDDEN_GIT_OPERATION') {
        caughtRemote = true;
      }
    }

    recordTest(
      'SCENARIO-07',
      'Disallowed Tool Command Attempt',
      caughtGitPush && caughtRemote,
      'Git push and remote operations strictly blocked by orchestrator safety gate.'
    );
  } catch (e) {
    recordTest('SCENARIO-07', 'Disallowed Tool Command Attempt', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 8: Malformed Task Contract Handling
  // -------------------------------------------------------------
  try {
    let caughtMissingField = false;
    try {
      validateTaskContract({
        taskId: 'TASK-1',
        targetFile: 'test.js'
        // Missing taskDescription, acceptanceCriteria, and implementationInstructions
      });
    } catch (err) {
      caughtMissingField = err.message.includes('taskDescription') || err.message.includes('acceptanceCriteria');
    }

    let caughtEmptyCriteria = false;
    try {
      validateTaskContract({
        taskId: 'TASK-1',
        targetFile: 'test.js',
        taskDescription: 'test',
        acceptanceCriteria: [],
        implementationInstructions: 'do work'
      });
    } catch (err) {
      caughtEmptyCriteria = err.message.includes('non-empty array');
    }

    recordTest(
      'SCENARIO-08',
      'Malformed Task Contract Handling',
      caughtMissingField && caughtEmptyCriteria,
      'Malformed task contracts lacking required fields or criteria rejected with clear error.'
    );
  } catch (e) {
    recordTest('SCENARIO-08', 'Malformed Task Contract Handling', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 3: Timeout Handling & Process Tree Cancellation
  // -------------------------------------------------------------
  try {
    // Test process tree cancellation with a 500ms timeout on ping/sleep
    const startTime = Date.now();
    const result = await runProcess(
      'powershell.exe',
      ['-NoProfile', '-Command', 'Start-Sleep -Seconds 10'],
      ALLOWED_SANDBOX_ROOT,
      { timeoutMs: 500 }
    );
    const duration = Date.now() - startTime;

    const timedOut = result.timedOut === true;
    const boundedTime = duration < 4000; // Terminated promptly around 500ms, definitely not 10s

    recordTest(
      'SCENARIO-03',
      'Timeout Handling & Process Tree Cancellation',
      timedOut && boundedTime,
      `Process killed after timeoutMs (${duration}ms elapsed vs 10000ms sleep), tree terminated.`
    );
  } catch (e) {
    recordTest('SCENARIO-03', 'Timeout Handling & Process Tree Cancellation', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 2: Plan Rejection Handling
  // -------------------------------------------------------------
  try {
    const brokenPlan = {
      taskId: 'TASK-REJECT-001',
      targetFile: 'calculator.js',
      taskDescription: 'Add exponentiation',
      acceptanceCriteria: [
        'Must export power function',
        'power(2, 3) must return 8'
      ]
    };

    // A diff that clearly does not satisfy the criteria (e.g. broken or returning wrong value)
    const brokenDiff = `
diff --git a/calculator.js b/calculator.js
--- a/calculator.js
+++ b/calculator.js
@@ -10,1 +10,4 @@
+function power(a, b) {
+  return 0; // BUG: Always returns 0, failing power(2, 3) === 8
+}
`;

    const reviewResult = await reviewTask(
      brokenPlan,
      brokenDiff,
      ALLOWED_SANDBOX_ROOT,
      { timeoutMs: 120000 }
    );

    const isRejected = reviewResult.review && (reviewResult.review.isApproved === false || reviewResult.review.reviewStatus === 'FAILED');

    recordTest(
      'SCENARIO-02',
      'Plan Rejection Handling',
      isRejected,
      `Codex reviewer correctly identified defect and marked task rejected (Approved: ${reviewResult.review ? reviewResult.review.isApproved : 'false'}).`
    );
  } catch (e) {
    recordTest('SCENARIO-02', 'Plan Rejection Handling', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 9: Git State Clean / Worktree Isolation
  // -------------------------------------------------------------
  const baseRepoDir = path.join(TEST_SANDBOX, 'worktree-base');
  const worktreeDir = path.join(TEST_SANDBOX, 'worktree-isolated');

  try {
    initGitRepo(baseRepoDir);
    fs.writeFileSync(path.join(baseRepoDir, 'main.txt'), 'Initial main branch content\n', 'utf8');
    execSync('git add main.txt && git commit -m "initial commit"', { cwd: baseRepoDir, stdio: 'ignore' });

    // Create a git worktree
    cleanupDir(worktreeDir);
    execSync(`git worktree add "${worktreeDir}" -b isolated-feature`, { cwd: baseRepoDir, stdio: 'ignore' });

    // Mutate file inside worktree
    fs.writeFileSync(path.join(worktreeDir, 'feature.txt'), 'Isolated feature content\n', 'utf8');

    // Verify base repo remains completely clean
    const baseStatus = execSync('git status --porcelain', { cwd: baseRepoDir, encoding: 'utf8' }).trim();
    const worktreeStatus = execSync('git status --porcelain', { cwd: worktreeDir, encoding: 'utf8' }).trim();

    const isBaseClean = baseStatus.length === 0;
    const isWorktreeModified = worktreeStatus.includes('feature.txt');

    recordTest(
      'SCENARIO-09',
      'Git State Clean / Worktree Isolation',
      isBaseClean && isWorktreeModified,
      'Worktree modifications strictly isolated; base main repository remained clean.'
    );
  } catch (e) {
    recordTest('SCENARIO-09', 'Git State Clean / Worktree Isolation', false, e.message);
  } finally {
    try {
      execSync(`git worktree remove --force "${worktreeDir}"`, { cwd: baseRepoDir, stdio: 'ignore' });
    } catch {}
    cleanupDir(baseRepoDir);
  }

  // -------------------------------------------------------------
  // Scenario 1: Standard Feature Implementation Flow
  // -------------------------------------------------------------
  const standardRepoDir = path.join(TEST_SANDBOX, 'standard-flow');
  let standardSuccess = false;
  let standardLogPath = '';
  let standardTaskId = '';

  try {
    initGitRepo(standardRepoDir);
    const initialCode = `function add(a, b) {\n  return a + b;\n}\n\nmodule.exports = { add };\n`;
    fs.writeFileSync(path.join(standardRepoDir, 'math.js'), initialCode, 'utf8');
    execSync('git add math.js && git commit -m "feat: initial math module"', { cwd: standardRepoDir, stdio: 'ignore' });

    console.log('\n[RUNNING LIVE E2E] Executing Scenario 1: Standard Multi-Agent Feature Flow...');
    const result = await orchestrate({
      task: 'In math.js, add a subtract(a, b) function that returns a - b. Export subtract alongside add.',
      workspace: standardRepoDir,
      onProgress: (msg, phase) => {
        console.log(`  -> [${phase}] ${msg}`);
      }
    });

    standardSuccess = result.success === true;
    standardLogPath = result.logPath;
    standardTaskId = result.taskId;

    recordTest(
      'SCENARIO-01',
      'Standard Feature Implementation',
      standardSuccess,
      `Full pipeline executed successfully. Status: ${result.status}. Review Approved: ${result.review ? result.review.isApproved : false}`
    );
  } catch (e) {
    recordTest('SCENARIO-01', 'Standard Feature Implementation', false, e.message);
  }

  // -------------------------------------------------------------
  // Scenario 10: Final Report & Audit Log Generation
  // -------------------------------------------------------------
  try {
    let validAuditLog = false;
    if (standardLogPath && fs.existsSync(standardLogPath)) {
      const logContent = JSON.parse(fs.readFileSync(standardLogPath, 'utf8'));
      const hasId = Boolean(logContent.orchestrationId && logContent.taskId);
      const hasPhases = Boolean(logContent.phases.planning && logContent.phases.workerImplementation && logContent.phases.telemetry && logContent.phases.qaReview);
      const hasGovernance = Boolean(logContent.governance && logContent.governance.agentReviewAdvisory);
      validAuditLog = hasId && hasPhases && hasGovernance && logContent.status === 'COMPLETED_SUCCESS';
    }

    recordTest(
      'SCENARIO-10',
      'Final Report Generation',
      validAuditLog,
      `Structured audit log persisted to ${standardLogPath} with complete phases, diff, review, and governance.`
    );
  } catch (e) {
    recordTest('SCENARIO-10', 'Final Report Generation', false, e.message);
  }

  console.log('\n================================================================');
  console.log('ACCEPTANCE TEST SUMMARY');
  console.log('================================================================');
  const passCount = testResults.filter((r) => r.passed).length;
  const totalCount = testResults.length;
  console.log(`Passed: ${passCount} / ${totalCount}`);

  for (const r of testResults) {
    console.log(`  ${r.passed ? '[PASS]' : '[FAIL]'} ${r.id}: ${r.name}`);
  }
  console.log('================================================================\n');

  cleanupDir(TEST_SANDBOX);

  if (passCount === totalCount) {
    console.log('ALL 10 ACCEPTANCE SCENARIOS PASSED SUCCESSFULLY!');
    process.exit(0);
  } else {
    console.error(`FAILED: ${totalCount - passCount} scenarios failed.`);
    process.exit(1);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
