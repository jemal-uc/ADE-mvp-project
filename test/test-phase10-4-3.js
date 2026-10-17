/**
 * Test Suite: Phase 10.4.3 Evidence-Aware QA Engine & Evidence Manifest
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const {
  VALIDATION_STATUSES,
  FAILURE_CATEGORIES,
  COVERAGE_STATUSES,
  createValidationRecord,
  EvidenceManifest
} = require('../src/evidence-manifest');
const { OrchestrationEngine } = require('../src/engine');
const { AgentRegistry } = require('../src/registry');
const { TASK_STATES } = require('../src/state-machine');

console.log('===============================================================');
console.log(' Phase 10.4.3 Evidence-Aware QA Engine & Manifest Test Suite');
console.log('===============================================================');

let passedTests = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ PASS: ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ FAIL: ${name}`);
    console.error(err);
    process.exit(1);
  }
}

async function main() {

// 1. Validation Statuses & Failure Categories Constants
await runTest('1. Constant Enums: 11 validation statuses & 4 failure categories', () => {
  assert.strictEqual(Object.keys(VALIDATION_STATUSES).length, 11);
  assert.strictEqual(VALIDATION_STATUSES.PASSED, 'PASSED');
  assert.strictEqual(VALIDATION_STATUSES.FAILED_ASSERTION, 'FAILED_ASSERTION');
  assert.strictEqual(VALIDATION_STATUSES.BUILD_FAILED, 'BUILD_FAILED');
  assert.strictEqual(VALIDATION_STATUSES.TEST_NOT_CONFIGURED, 'TEST_NOT_CONFIGURED');
  assert.strictEqual(VALIDATION_STATUSES.TOOLCHAIN_MISSING, 'TOOLCHAIN_MISSING');
  assert.strictEqual(VALIDATION_STATUSES.ENVIRONMENT_ERROR, 'ENVIRONMENT_ERROR');
  assert.strictEqual(VALIDATION_STATUSES.EXECUTION_TIMEOUT, 'EXECUTION_TIMEOUT');
  assert.strictEqual(VALIDATION_STATUSES.PERMISSION_BLOCKED, 'PERMISSION_BLOCKED');
  assert.strictEqual(VALIDATION_STATUSES.INSUFFICIENT_EVIDENCE, 'INSUFFICIENT_EVIDENCE');
  assert.strictEqual(VALIDATION_STATUSES.VALIDATION_NOT_APPLICABLE, 'VALIDATION_NOT_APPLICABLE');
  assert.strictEqual(VALIDATION_STATUSES.SKIPPED_WITH_REASON, 'SKIPPED_WITH_REASON');

  assert.strictEqual(FAILURE_CATEGORIES.SUCCESS, 'SUCCESS');
  assert.strictEqual(FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT, 'IMPLEMENTATION_DEFECT');
  assert.strictEqual(FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE, 'VALIDATION_INFRASTRUCTURE_ISSUE');
  assert.strictEqual(FAILURE_CATEGORIES.INSUFFICIENT_EVIDENCE, 'INSUFFICIENT_EVIDENCE');
});

// 2. createValidationRecord: Success classification
await runTest('2. createValidationRecord: maps exitCode 0 to SUCCESS', () => {
  const rec = createValidationRecord({
    status: VALIDATION_STATUSES.PASSED,
    exitCode: 0,
    output: 'All 5 tests passed',
    command: 'pytest',
    toolchain: 'python',
    projectProfile: 'python-cli'
  });

  assert.strictEqual(rec.classification, VALIDATION_STATUSES.PASSED);
  assert.strictEqual(rec.category, FAILURE_CATEGORIES.SUCCESS);
  assert.strictEqual(rec.passed, true);
  assert.ok(rec.validationId.startsWith('VAL-'));
});

// 3. createValidationRecord: Assertion failure classification
await runTest('3. createValidationRecord: maps assertion failure to IMPLEMENTATION_DEFECT', () => {
  const rec = createValidationRecord({
    status: VALIDATION_STATUSES.FAILED_ASSERTION,
    exitCode: 1,
    output: 'AssertionError: expected 5 to equal 4',
    command: 'npm test',
    toolchain: 'node',
    projectProfile: 'web-spa-react'
  });

  assert.strictEqual(rec.classification, VALIDATION_STATUSES.FAILED_ASSERTION);
  assert.strictEqual(rec.category, FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT);
  assert.strictEqual(rec.passed, false);
  assert.ok(rec.suggestedRemediation.includes('Inspect failing assertion'));
});

// 4. createValidationRecord: Missing toolchain classification
await runTest('4. createValidationRecord: detects missing toolchain output as VALIDATION_INFRASTRUCTURE_ISSUE', () => {
  const rec = createValidationRecord({
    status: 'TEST_FAILED',
    exitCode: 127,
    output: "'cargo' is not recognized as the name of a cmdlet, function, script file, or operable program.",
    command: 'cargo test',
    toolchain: 'cargo',
    projectProfile: 'rust-cli'
  });

  assert.strictEqual(rec.classification, VALIDATION_STATUSES.TOOLCHAIN_MISSING);
  assert.strictEqual(rec.category, FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE);
  assert.strictEqual(rec.passed, false);
  assert.ok(rec.suggestedRemediation.includes('Do not rewrite code to fix missing host tools'));
});

// 5. createValidationRecord: Syntax/Compilation failure
await runTest('5. createValidationRecord: maps syntax error to BUILD_FAILED under IMPLEMENTATION_DEFECT', () => {
  const rec = createValidationRecord({
    status: 'TEST_FAILED',
    exitCode: 1,
    output: 'SyntaxError: Unexpected token { in calculator.py line 12',
    command: 'python -m py_compile calculator.py',
    toolchain: 'python'
  });

  assert.strictEqual(rec.classification, VALIDATION_STATUSES.BUILD_FAILED);
  assert.strictEqual(rec.category, FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT);
  assert.strictEqual(rec.passed, false);
});

// 6. EvidenceManifest: Construction & Requirement Initialization
await runTest('6. EvidenceManifest: maps criteria array to individual requirements', () => {
  const manifest = new EvidenceManifest({
    taskId: 'TASK-100',
    revisionRound: 1,
    projectProfile: 'python-cli',
    criteria: [
      'Create calculator.py supporting addition (+)',
      'Create calculator.py supporting subtraction (-)'
    ],
    targetFiles: ['calculator.py']
  });

  assert.strictEqual(manifest.requirements.length, 2);
  assert.strictEqual(manifest.requirements[0].requirementId, 'REQ-1');
  assert.strictEqual(manifest.requirements[0].coverageStatus, COVERAGE_STATUSES.UNVERIFIED);
  assert.strictEqual(manifest.requirements[1].requirementId, 'REQ-2');
});

// 7. EvidenceManifest: evaluateCriteriaEvidence with Diff & Passing Validation
await runTest('7. EvidenceManifest: verifies requirements when diff exists and validation passed', () => {
  const manifest = new EvidenceManifest({
    taskId: 'TASK-101',
    revisionRound: 1,
    projectProfile: 'python-cli',
    criteria: ['Implement add function', 'Implement subtract function'],
    targetFiles: ['calculator.py']
  });

  const valRec = createValidationRecord({
    status: VALIDATION_STATUSES.PASSED,
    exitCode: 0,
    output: '2 tests passed',
    command: 'python -m unittest'
  });

  manifest.evaluateCriteriaEvidence({
    gitDiff: '+def add(a, b): return a + b\n+def sub(a, b): return a - b',
    scopeEvaluation: { valid: true, violations: [] },
    validationRecord: valRec
  });

  const summary = manifest.summarize();
  assert.strictEqual(summary.totalRequirements, 2);
  assert.strictEqual(summary.verifiedCount, 2);
  assert.strictEqual(summary.blockedCount, 0);
  assert.strictEqual(summary.overallCategory, FAILURE_CATEGORIES.SUCCESS);
  assert.strictEqual(summary.isFullyVerified, true);
  assert.strictEqual(summary.canApproveTechnically, true);
});

// 8. EvidenceManifest: Scope Violation blocks all requirements
await runTest('8. EvidenceManifest: strict scope violation marks requirements as BLOCKED', () => {
  const manifest = new EvidenceManifest({
    taskId: 'TASK-102',
    revisionRound: 1,
    projectProfile: 'python-cli',
    criteria: ['Implement add function'],
    targetFiles: ['calculator.py']
  });

  manifest.evaluateCriteriaEvidence({
    gitDiff: '+modified unauthorized file',
    scopeEvaluation: { valid: false, violations: ['Modified unauthorized file: secret.py'] },
    validationRecord: null
  });

  const summary = manifest.summarize();
  assert.strictEqual(summary.blockedCount, 1);
  assert.strictEqual(summary.canApproveTechnically, false);
  assert.strictEqual(manifest.requirements[0].responsibleValidator, 'ScopeGuard');
});

// 9. EvidenceManifest: Infrastructure Issue identifies blocker without code defect
await runTest('9. EvidenceManifest: infrastructure error sets hasInfrastructureBlocker flag', () => {
  const manifest = new EvidenceManifest({
    taskId: 'TASK-103',
    revisionRound: 1,
    projectProfile: 'rust-cli',
    criteria: ['Implement cargo binary'],
    targetFiles: ['src/main.rs']
  });

  const valRec = createValidationRecord({
    status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
    exitCode: 127,
    output: 'cargo command not found',
    command: 'cargo test',
    toolchain: 'cargo'
  });

  manifest.evaluateCriteriaEvidence({
    gitDiff: '+fn main() {}',
    scopeEvaluation: { valid: true, violations: [] },
    validationRecord: valRec
  });

  const summary = manifest.summarize();
  assert.strictEqual(summary.overallCategory, FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE);
  assert.strictEqual(summary.hasInfrastructureBlocker, true);
  assert.strictEqual(summary.hasActionableCodeDefect, false);
});

const { BaseAgentAdapter } = require('../src/adapters/base');

// 10. Orchestrator Policy: Infrastructure Issue halts revisions immediately without code rewrites
await runTest('10. Orchestrator Policy: revision loop halts and marks task BLOCKED on infrastructure issue', async () => {
  const sandboxRoot = path.resolve(__dirname, '..', '..', 'sandbox');
  if (!fs.existsSync(sandboxRoot)) fs.mkdirSync(sandboxRoot, { recursive: true });
  const tempDir = path.join(sandboxRoot, 'infra-test-' + Date.now());
  fs.mkdirSync(tempDir, { recursive: true });

  const customRegistry = new AgentRegistry();
  customRegistry.adapters.clear();

  class MockAnalyst extends BaseAgentAdapter {
    constructor() {
      super({
        id: 'mock-analyst',
        name: 'Mock Analyst',
        supportedRoles: ['analyst', 'orchestrator'],
        capabilities: ['planning']
      });
    }
    async checkReadiness() { return { ready: true }; }
    async executePlan() {
      return {
        taskPlan: {
          taskId: 'TASK-INFRA',
          targetFile: 'src/main.rs',
          taskDescription: 'Rust CLI task',
          acceptanceCriteria: ['Valid rust binary'],
          implementationInstructions: 'Write main.rs'
        }
      };
    }
    async executeVerification() {
      return {
        verification: { verdict: 'MISMATCH', aligned: false }
      };
    }
  }

  let workerInvocationCount = 0;
  class MockWorker extends BaseAgentAdapter {
    constructor() {
      super({
        id: 'mock-worker',
        name: 'Mock Worker',
        supportedRoles: ['implementer'],
        capabilities: ['coding', 'file-editing']
      });
    }
    async checkReadiness() { return { ready: true }; }
    async executeWork() {
      workerInvocationCount++;
      const rsFile = path.join(tempDir, 'src', 'main.rs');
      fs.mkdirSync(path.dirname(rsFile), { recursive: true });
      fs.writeFileSync(rsFile, 'fn main() { println!("hello"); }', 'utf8');
      return { exitCode: 0, durationMs: 100, timedOut: false };
    }
  }

  class MockReviewer extends BaseAgentAdapter {
    constructor() {
      super({
        id: 'mock-reviewer',
        name: 'Mock Reviewer',
        supportedRoles: ['reviewer'],
        capabilities: ['diff-review', 'test-analysis']
      });
    }
    async checkReadiness() { return { ready: true }; }
    async executeReview() {
      return {
        review: { isApproved: false, reviewStatus: 'FAILED', qaVerdict: 'Missing cargo' }
      };
    }
  }

  customRegistry.register(new MockAnalyst());
  customRegistry.register(new MockWorker());
  customRegistry.register(new MockReviewer());

  const eng = new OrchestrationEngine(customRegistry);

  // Submit task with a test command that fails with command not found
  const created = eng.createTask({
    task: 'Create rust CLI tool',
    workspace: tempDir,
    testCmd: 'non_existent_toolchain_binary_12345 --test',
    roles: { orchestrator: 'mock-analyst', analyst: 'mock-analyst', implementer: 'mock-worker', reviewer: 'mock-reviewer' },
    maxRevisions: 2
  });

  const finalStatus = await eng.executeTask(created.id);

  // The task MUST halt at round 1 without calling worker for revision 2 and 3!
  assert.strictEqual(workerInvocationCount, 1, 'Worker should NOT be called in revision loop for infrastructure errors');
  assert.strictEqual(finalStatus.status, TASK_STATES.BLOCKED);
  assert.strictEqual(finalStatus.error.code, 'VALIDATION_INFRASTRUCTURE_ISSUE');
  assert.ok(finalStatus.evidenceManifest !== null);

  // Cleanup
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
});

  console.log('---------------------------------------------------------------');
  console.log(` Test Summary: ${passedTests} passed, 0 failed`);
  console.log('---------------------------------------------------------------');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
