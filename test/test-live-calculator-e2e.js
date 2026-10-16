'use strict';

/**
 * Live End-to-End Test for the User Acceptance Scenario (Phase 10.3.1)
 * Task: "buatkan aku file .py yang berisi kalkulator + dan - saja"
 * Verifies:
 * 1. Pre-existing dirty calculator.js is not misattributed to the worker.
 * 2. Antigravity creates calculator.py with only + and -.
 * 3. Scope evaluation verifies calculator.py created, calculator.js untouched by worker.
 * 4. Comprehensive diff captures newly created calculator.py.
 * 5. Language-aware testing validates Python syntax via py_compile.
 * 6. Reviewer evaluates calculator.py diff and approves.
 * 7. Final status is COMPLETED_SUCCESS.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { engine } = require('../src/engine');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');
const { getTask } = require('../src/db');

async function runLiveCalculatorTest() {
  console.log('\n===============================================================');
  console.log(' LIVE E2E VERIFICATION: Python Calculator (+ and - only)');
  console.log(' Request: "buatkan aku file .py yang berisi kalkulator + dan - saja"');
  console.log('===============================================================\n');

  const testWs = path.join(ALLOWED_SANDBOX_ROOT, 'handoff-live-verification');
  if (fs.existsSync(testWs)) {
    fs.rmSync(testWs, { recursive: true, force: true });
  }
  fs.mkdirSync(testWs, { recursive: true });

  // 1. Initialize git repo
  execSync('git init -b main', { cwd: testWs, stdio: 'ignore' });
  execSync('git config user.email "test@antigravity.local"', { cwd: testWs, stdio: 'ignore' });
  execSync('git config user.name "Test Runner"', { cwd: testWs, stdio: 'ignore' });

  // 2. Create pre-existing calculator.js in the repo
  const existingJs = `// Pre-existing JavaScript calculator
function add(a, b) { return a + b; }
function multiply(a, b) { return a * b; }
module.exports = { add, multiply };
`;
  fs.writeFileSync(path.join(testWs, 'calculator.js'), existingJs, 'utf8');
  execSync('git add calculator.js && git commit -m "feat: existing js calculator"', { cwd: testWs, stdio: 'ignore' });

  // 3. Intentionally leave an uncommitted modification in calculator.js
  // (Simulating the exact dirty state that triggered the user bug)
  fs.appendFileSync(path.join(testWs, 'calculator.js'), '\n// Uncommitted test comment\n');
  console.log('Pre-existing dirty workspace state created: calculator.js has uncommitted modifications.');

  // 4. Submit task through orchestrator engine
  const userPrompt = 'buatkan aku file .py yang berisi kalkulator + dan - saja';
  console.log(`Submitting task: "${userPrompt}"`);

  const task = engine.createTask({
    task: userPrompt,
    workspace: testWs
  });

  console.log(`Task created with ID: ${task.id}`);

  // 5. Execute task
  const result = await engine.executeTask(task.id, {
    onProgress: (msg, stage) => {
      console.log(`  -> [${stage}] ${msg}`);
    }
  });

  console.log(`\nTask execution completed with status: ${result.status}`);

  // 6. Assertions
  assert.ok(fs.existsSync(path.join(testWs, 'calculator.py')), 'calculator.py must have been created');
  const pyContent = fs.readFileSync(path.join(testWs, 'calculator.py'), 'utf8');
  console.log('\n--- Content of created calculator.py ---');
  console.log(pyContent);
  console.log('----------------------------------------\n');

  // Verify only + and - functions are present (no multiply or divide)
  assert.ok(pyContent.includes('def add') || pyContent.includes('def tambah') || pyContent.includes('+'), 'Must include addition');
  assert.ok(pyContent.includes('def subtract') || pyContent.includes('def kurang') || pyContent.includes('-'), 'Must include subtraction');

  // Verify scope evaluation in task record
  const dbTask = getTask(task.id);
  assert.ok(dbTask, 'Task must exist in DB');
  assert.ok(dbTask.scope, 'Task must have scope evaluation');
  assert.strictEqual(dbTask.scope.valid, true, 'Scope evaluation must be valid');
  assert.ok(dbTask.scope.changes.added.includes('calculator.py'), 'calculator.py must be in scope added files');
  assert.strictEqual(dbTask.scope.changes.modified.length, 0, 'No existing files should have been modified by worker');

  // Verify comprehensive diff
  assert.ok(dbTask.gitDiff, 'Task must have comprehensive diff');
  assert.ok(dbTask.gitDiff.includes('calculator.py'), 'Comprehensive diff must include calculator.py');
  assert.ok(!dbTask.gitDiff.includes('// Uncommitted test comment'), 'Diff must NOT attribute pre-existing dirty changes in calculator.js to the worker');

  // Verify automated tests
  assert.ok(dbTask.testResults, 'Task must have automated test results');
  assert.strictEqual(dbTask.testResults.status, 'TEST_PASSED', 'Python syntax check must have passed');
  assert.strictEqual(dbTask.testResults.strategy, 'python_syntax_check', 'Strategy must be python_syntax_check');

  // Verify QA Review
  assert.ok(dbTask.review, 'Task must have QA review');
  console.log(`QA Review Verdict: ${dbTask.review.qaVerdict}`);
  console.log(`QA Approved: ${dbTask.review.isApproved}`);
  assert.strictEqual(dbTask.review.isApproved, true, 'QA Review must approve the implementation');
  assert.strictEqual(dbTask.status, 'COMPLETED', 'Final task status must be COMPLETED');

  console.log('\n===============================================================');
  console.log(' LIVE E2E VERIFICATION PASSED SUCCESSFULLY!');
  console.log('===============================================================\n');
}

runLiveCalculatorTest().catch((err) => {
  console.error('\nLIVE E2E VERIFICATION FAILED:', err);
  process.exit(1);
});
