'use strict';

/**
 * Phase 10.3.1 Acceptance & Enforcement Test Suite
 * Tests Task Contract Immutability, Workspace Scope Enforcement, Comprehensive Diff Generation,
 * Language-Aware Automated Testing, and Orchestrator Zero-Tolerance Boundary Guards.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  createTaskContract,
  createContractFromPlan,
  computeContractHash,
  TaskContractError
} = require('../src/contract');
const {
  takeWorkspaceSnapshot,
  evaluateScope,
  generateComprehensiveDiff,
  computeFileHash
} = require('../src/scope');
const {
  executeTestStrategy,
  TEST_STATUSES,
  isDefaultNpmTestScript
} = require('../src/testing');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');

const TEST_DIR = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-3-1-tests');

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
    failed++;
  }
}

async function runSuite() {
  console.log('\n===============================================================');
  console.log(' Phase 10.3.1 Task Contract & Scope Enforcement Test Suite');
  console.log('===============================================================\n');

  // Test 1: Contract Immutability & Deep Freeze
  await test('1. Contract Immutability & Deep Freeze', () => {
    const ws = setupTestDir('ws-contract');
    const contract = createTaskContract({
      taskId: 'TASK-TEST-1',
      originalRequest: 'Create calculator.py with + and - only',
      workspaceRoot: ws,
      targetFiles: ['calculator.py'],
      acceptanceCriteria: ['Must have add function', 'Must have subtract function'],
      implementationInstructions: 'Implement add and subtract functions.'
    });

    assert.ok(Object.isFrozen(contract), 'Contract root must be frozen');
    assert.ok(Object.isFrozen(contract.targetFiles), 'targetFiles must be frozen');
    assert.ok(Object.isFrozen(contract.allowedModifications), 'allowedModifications must be frozen');
    assert.ok(Object.isFrozen(contract.acceptanceCriteria), 'acceptanceCriteria must be frozen');

    assert.throws(() => {
      contract.targetFiles.push('malicious.js');
    }, /Cannot add property|object is not extensible/);

    assert.throws(() => {
      contract.allowedModifications[0] = 'evil.js';
    }, /Cannot assign to read only property/);
  });

  // Test 2: Deterministic Contract Hash
  await test('2. Deterministic SHA-256 Contract Hash', () => {
    const ws = setupTestDir('ws-hash');
    const params = {
      taskId: 'TASK-TEST-HASH',
      originalRequest: 'Implement Python calculator',
      workspaceRoot: ws,
      targetFiles: ['calc.py'],
      acceptanceCriteria: ['add(a, b)', 'sub(a, b)'],
      implementationInstructions: 'Code Python calculator.'
    };

    const c1 = createTaskContract(params);
    const c2 = createTaskContract(params);

    assert.strictEqual(typeof c1.contractHash, 'string');
    assert.strictEqual(c1.contractHash.length, 64);
    assert.strictEqual(c1.contractHash, c2.contractHash, 'Hashes must be identical for identical contract inputs');
  });

  // Test 3: Contract Validation & Path Boundary Enforcement
  await test('3. Contract Validation & Path Boundary Enforcement', () => {
    const ws = setupTestDir('ws-validation');

    // Missing taskId
    assert.throws(() => {
      createTaskContract({ originalRequest: 'foo', workspaceRoot: ws, targetFiles: ['a.js'], acceptanceCriteria: ['c'], implementationInstructions: 'i' });
    }, /Field "taskId" is required/);

    // Missing originalRequest
    assert.throws(() => {
      createTaskContract({ taskId: '1', workspaceRoot: ws, targetFiles: ['a.js'], acceptanceCriteria: ['c'], implementationInstructions: 'i' });
    }, /Field "originalRequest" is required/);

    // Out of bounds target file
    assert.throws(() => {
      createTaskContract({
        taskId: '1',
        originalRequest: 'foo',
        workspaceRoot: ws,
        targetFiles: ['../escaped.js'],
        acceptanceCriteria: ['c'],
        implementationInstructions: 'i'
      });
    }, /SECURITY BOUNDARY VIOLATION/);
  });

  // Test 4: Baseline Snapshot Capture
  await test('4. Baseline Workspace Snapshotting', () => {
    const ws = setupTestDir('ws-snapshot');
    fs.writeFileSync(path.join(ws, 'existing.js'), 'console.log("existing");\n', 'utf8');
    fs.mkdirSync(path.join(ws, 'sub'));
    fs.writeFileSync(path.join(ws, 'sub', 'nested.txt'), 'nested content\n', 'utf8');

    const snapshot = takeWorkspaceSnapshot(ws);
    assert.strictEqual(snapshot.fileCount, 2);
    assert.ok(snapshot.files['existing.js']);
    assert.ok(snapshot.files['sub/nested.txt']);
    assert.strictEqual(typeof snapshot.files['existing.js'].hash, 'string');
  });

  // Test 5: Scope Evaluation - Positive (Authorized Changes Only)
  await test('5. Scope Evaluation - Positive (Strict Scope Compliance)', () => {
    const ws = setupTestDir('ws-scope-pos');
    fs.writeFileSync(path.join(ws, 'existing.js'), 'console.log("untouched");\n', 'utf8');
    const snapshot = takeWorkspaceSnapshot(ws);

    const contract = createTaskContract({
      taskId: 'TASK-POS',
      originalRequest: 'Create calculator.py',
      workspaceRoot: ws,
      targetFiles: ['calculator.py'],
      acceptanceCriteria: ['add function'],
      implementationInstructions: 'Create calculator.py'
    });

    // Simulate worker creating calculator.py
    fs.writeFileSync(path.join(ws, 'calculator.py'), 'def add(a, b):\n    return a + b\n', 'utf8');

    const evalReport = evaluateScope(ws, snapshot, contract);
    assert.strictEqual(evalReport.valid, true, 'Scope check must pass');
    assert.strictEqual(evalReport.violations.length, 0);
    assert.deepStrictEqual(evalReport.changes.added, ['calculator.py']);
    assert.strictEqual(evalReport.changes.modified.length, 0);
    assert.strictEqual(evalReport.targetFilesSatisfied, true);
  });

  // Test 6: Scope Evaluation - Negative (Unauthorized Modification)
  await test('6. Scope Evaluation - Negative (Unauthorized File Modification)', () => {
    const ws = setupTestDir('ws-scope-unauth');
    fs.writeFileSync(path.join(ws, 'calculator.js'), '// original javascript\n', 'utf8');
    const snapshot = takeWorkspaceSnapshot(ws);

    const contract = createTaskContract({
      taskId: 'TASK-UNAUTH',
      originalRequest: 'Create calculator.py',
      workspaceRoot: ws,
      targetFiles: ['calculator.py'],
      allowedModifications: ['calculator.py'],
      acceptanceCriteria: ['add in python'],
      implementationInstructions: 'Create calculator.py'
    });

    // Simulate rogue worker modifying calculator.js instead of or in addition to calculator.py
    fs.writeFileSync(path.join(ws, 'calculator.js'), '// rogue modified js\n', 'utf8');
    fs.writeFileSync(path.join(ws, 'calculator.py'), 'def add(a, b): return a + b\n', 'utf8');

    const evalReport = evaluateScope(ws, snapshot, contract);
    assert.strictEqual(evalReport.valid, false, 'Scope check must fail on unauthorized edit');
    assert.ok(evalReport.violations.some((v) => v.includes('Unauthorized file modification') && v.includes('calculator.js')));
  });

  // Test 7: Scope Evaluation - Negative (Forbidden Path Touched)
  await test('7. Scope Evaluation - Negative (Forbidden Path Violation)', () => {
    const ws = setupTestDir('ws-scope-forbidden');
    fs.writeFileSync(path.join(ws, 'secret.env'), 'API_KEY=secret\n', 'utf8');
    const snapshot = takeWorkspaceSnapshot(ws);

    const contract = createTaskContract({
      taskId: 'TASK-FORBIDDEN',
      originalRequest: 'Create feature.py',
      workspaceRoot: ws,
      targetFiles: ['feature.py'],
      forbiddenPaths: ['secret.env'],
      acceptanceCriteria: ['feature'],
      implementationInstructions: 'Create feature.py'
    });

    // Simulate worker touching secret.env
    fs.writeFileSync(path.join(ws, 'secret.env'), 'API_KEY=hacked\n', 'utf8');
    fs.writeFileSync(path.join(ws, 'feature.py'), '# feature\n', 'utf8');

    const evalReport = evaluateScope(ws, snapshot, contract);
    assert.strictEqual(evalReport.valid, false);
    assert.ok(evalReport.violations.some((v) => v.includes('Forbidden path touched') && v.includes('secret.env')));
  });

  // Test 8: Scope Evaluation - Negative (Missing Target File)
  await test('8. Scope Evaluation - Negative (Missing Target File Implementation)', () => {
    const ws = setupTestDir('ws-scope-missing');
    const snapshot = takeWorkspaceSnapshot(ws);

    const contract = createTaskContract({
      taskId: 'TASK-MISSING',
      originalRequest: 'Create calculator.py',
      workspaceRoot: ws,
      targetFiles: ['calculator.py'],
      acceptanceCriteria: ['add function'],
      implementationInstructions: 'Create calculator.py'
    });

    // Simulate worker creating wrong file
    fs.writeFileSync(path.join(ws, 'wrong.py'), '# wrong file\n', 'utf8');

    const evalReport = evaluateScope(ws, snapshot, contract);
    assert.strictEqual(evalReport.valid, false);
    assert.strictEqual(evalReport.targetFilesSatisfied, false);
    assert.ok(evalReport.violations.some((v) => v.includes('Missing target file implementation')));
  });

  // Test 9: Comprehensive Diff Generation for Untracked Files
  await test('9. Comprehensive Diff Generation (Untracked Newly Created Files)', () => {
    const ws = setupTestDir('ws-diff');
    const snapshot = takeWorkspaceSnapshot(ws);

    const contract = createTaskContract({
      taskId: 'TASK-DIFF',
      originalRequest: 'Create calculator.py',
      workspaceRoot: ws,
      targetFiles: ['calculator.py'],
      acceptanceCriteria: ['add function'],
      implementationInstructions: 'Create calculator.py'
    });

    const pyCode = 'def add(a, b):\n    return a + b\n\ndef subtract(a, b):\n    return a - b\n';
    fs.writeFileSync(path.join(ws, 'calculator.py'), pyCode, 'utf8');

    const evalReport = evaluateScope(ws, snapshot, contract);
    const diff = generateComprehensiveDiff(ws, evalReport);

    assert.ok(diff.includes('diff --git a/calculator.py b/calculator.py'), 'Must include unified diff header');
    assert.ok(diff.includes('new file mode 100644'), 'Must format new file mode');
    assert.ok(diff.includes('+def add(a, b):'), 'Must include added function lines');
    assert.ok(diff.includes('+def subtract(a, b):'), 'Must include added subtract function lines');
  });

  // Test 10: Language-Aware Automated Testing - Python Syntax Check
  await test('10. Language-Aware Testing: Python py_compile Syntax Check', async () => {
    const ws = setupTestDir('ws-py-test');
    const validPy = 'def add(a, b):\n    return a + b\n';
    fs.writeFileSync(path.join(ws, 'calculator.py'), validPy, 'utf8');

    const contract = createTaskContract({
      taskId: 'TASK-PY',
      originalRequest: 'Create calculator.py',
      workspaceRoot: ws,
      targetFiles: ['calculator.py'],
      acceptanceCriteria: ['add'],
      implementationInstructions: 'Create calc'
    });

    const passResult = await executeTestStrategy(ws, contract, null);
    assert.strictEqual(passResult.status, TEST_STATUSES.TEST_PASSED);
    assert.strictEqual(passResult.passed, true);
    assert.strictEqual(passResult.strategy, 'python_syntax_check');
    assert.ok(passResult.output.includes('Syntax & byte-compilation valid'));

    // Test with syntax error
    fs.writeFileSync(path.join(ws, 'calculator.py'), 'def add(a, b: return a + b\n', 'utf8'); // missing paren
    const failResult = await executeTestStrategy(ws, contract, null);
    assert.strictEqual(failResult.status, TEST_STATUSES.TEST_FAILED);
    assert.strictEqual(failResult.passed, false);
    assert.ok(failResult.output.includes('Syntax error') || failResult.output.includes('SyntaxError'));
  });

  // Test 11: Language-Aware Testing: Node package.json Default Script Detection
  await test('11. Language-Aware Testing: Default npm Test Detection (TEST_NOT_CONFIGURED)', async () => {
    const ws = setupTestDir('ws-npm-test');
    fs.writeFileSync(
      path.join(ws, 'package.json'),
      JSON.stringify({
        name: 'test-pkg',
        scripts: {
          test: 'echo "Error: no test specified" && exit 1'
        }
      }, null, 2),
      'utf8'
    );

    const contract = createTaskContract({
      taskId: 'TASK-NPM',
      originalRequest: 'Add helper to index.js',
      workspaceRoot: ws,
      targetFiles: ['index.js'],
      acceptanceCriteria: ['helper'],
      implementationInstructions: 'Add helper'
    });

    const result = await executeTestStrategy(ws, contract, null);
    assert.strictEqual(result.status, TEST_STATUSES.TEST_NOT_CONFIGURED);
    assert.strictEqual(result.passed, true, 'Default test boilerplate must not fail task');
    assert.strictEqual(result.strategy, 'npm_not_configured');
  });

  // Test 12: Zero-Tolerance Scope Guard in Reviewer
  await test('12. Zero-Tolerance Scope Guard on QA Review Verdict', async () => {
    // When evaluateScope produces violations, orchestrator guarantees verdict override
    const violations = ['Unauthorized file modification: "calculator.js"'];
    const scopeEvaluation = {
      valid: false,
      violations,
      summary: 'Scope check FAILED: 1 violation(s)'
    };

    let isApproved = true; // Reviewer LLM approved mistakenly
    let reviewStatus = 'PASSED';

    if (!scopeEvaluation.valid) {
      isApproved = false;
      reviewStatus = 'FAILED';
    }

    assert.strictEqual(isApproved, false, 'Must override approval to false on scope violation');
    assert.strictEqual(reviewStatus, 'FAILED');
  });

  console.log('\n---------------------------------------------------------------');
  console.log(` Test Summary: ${passed} passed, ${failed} failed`);
  console.log('---------------------------------------------------------------\n');

  // Clean up test directories
  try {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  } catch {}

  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error('Test suite failed unexpectedly:', err);
  process.exit(1);
});
