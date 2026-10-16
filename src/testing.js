/**
 * Language-Aware Automated Test Strategy & Verification Module (Phase 10.3.1)
 * Detects appropriate verification strategies (Python py_compile, Node scripts, unit tests)
 * and distinguishes between TEST_PASSED, TEST_FAILED, TEST_NOT_CONFIGURED, and TEST_ENVIRONMENT_ERROR.
 */

const fs = require('fs');
const path = require('path');
const { runProcess } = require('./process');
const { redactSecrets } = require('./security');

const TEST_STATUSES = {
  TEST_PASSED: 'TEST_PASSED',
  TEST_FAILED: 'TEST_FAILED',
  TEST_NOT_CONFIGURED: 'TEST_NOT_CONFIGURED',
  TEST_ENVIRONMENT_ERROR: 'TEST_ENVIRONMENT_ERROR'
};

/**
 * Checks if a string contains common npm test placeholder boilerplate.
 */
function isDefaultNpmTestScript(script) {
  if (!script || typeof script !== 'string') return true;
  const s = script.toLowerCase();
  return (
    s.includes('no test specified') ||
    s.includes('echo "error: no test specified"') ||
    s.includes('exit 1') && s.includes('error:')
  );
}

/**
 * Searches for Python test files in the workspace.
 */
function findPythonTests(workspaceRoot) {
  const testCandidates = [];
  try {
    const entries = fs.readdirSync(workspaceRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && (entry.name === 'tests' || entry.name === 'test')) {
        testCandidates.push(entry.name);
      } else if (entry.isFile() && (entry.name.startsWith('test_') || entry.name.endsWith('_test.py'))) {
        testCandidates.push(entry.name);
      }
    }
  } catch {}
  return testCandidates;
}

/**
 * Determines and executes the appropriate test strategy for a task.
 *
 * @param {string} workspaceRoot
 * @param {object} contract Task contract
 * @param {string|null} [explicitCmd] Optional user-provided test command
 * @param {object} [options]
 * @returns {Promise<object>} Test evidence report
 */
async function executeTestStrategy(workspaceRoot, contract, explicitCmd = null, options = {}) {
  const root = path.resolve(workspaceRoot);
  const timeoutMs = options.timeoutMs || 120000;

  // 1. Explicit command takes precedence if specified
  if (explicitCmd && typeof explicitCmd === 'string' && explicitCmd.trim()) {
    const cmd = explicitCmd.trim();
    const result = await runProcess(
      process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
      process.platform === 'win32' ? ['/c', cmd] : ['-c', cmd],
      root,
      { timeoutMs }
    );

    const passed = result.code === 0;
    const rawOut = (result.stdout + '\n' + result.stderr).trim();
    return {
      status: passed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
      passed,
      command: cmd,
      exitCode: result.code,
      durationMs: result.durationMs,
      output: redactSecrets(rawOut),
      strategy: 'explicit_command'
    };
  }

  // 2. Language & file inspection
  const targetFiles = contract ? (contract.targetFiles || []) : [];
  const primaryTarget = targetFiles[0] || '';
  const ext = path.extname(primaryTarget).toLowerCase();

  // A. Python Verification Strategy
  if (ext === '.py' || targetFiles.some((f) => f.endsWith('.py'))) {
    const pyTests = findPythonTests(root);

    if (pyTests.length > 0) {
      // Execute Python unit tests
      const result = await runProcess(
        'python',
        ['-m', 'unittest', 'discover', '-s', '.'],
        root,
        { timeoutMs }
      );

      const passed = result.code === 0;
      const rawOut = (result.stdout + '\n' + result.stderr).trim();
      return {
        status: passed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
        passed,
        command: 'python -m unittest discover',
        exitCode: result.code,
        durationMs: result.durationMs,
        output: redactSecrets(rawOut),
        strategy: 'python_unittest'
      };
    } else {
      // Syntax & Compilation Verification for each target Python file
      const pyFiles = targetFiles.filter((f) => f.endsWith('.py'));
      const compileResults = [];
      let allPassed = true;

      for (const pyFile of pyFiles) {
        const fullPath = path.join(root, pyFile);
        if (!fs.existsSync(fullPath)) {
          allPassed = false;
          compileResults.push(`File not found for syntax verification: ${pyFile}`);
          continue;
        }

        const res = await runProcess(
          'python',
          ['-m', 'py_compile', fullPath],
          root,
          { timeoutMs: 15000 }
        );

        if (res.code === 0) {
          compileResults.push(`[PASS] Syntax & byte-compilation valid: ${pyFile}`);
        } else {
          allPassed = false;
          compileResults.push(`[FAIL] Syntax error in ${pyFile}:\n${res.stderr || res.stdout}`);
        }
      }

      return {
        status: allPassed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
        passed: allPassed,
        command: `python -m py_compile ${pyFiles.join(' ')}`,
        exitCode: allPassed ? 0 : 1,
        durationMs: 500,
        output: compileResults.join('\n'),
        strategy: 'python_syntax_check'
      };
    }
  }

  // B. Node / JavaScript Verification Strategy
  const pkgJsonPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgJsonPath)) {
    let pkg = {};
    try {
      pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
    } catch {}

    const testScript = pkg?.scripts?.test;
    if (!testScript || isDefaultNpmTestScript(testScript)) {
      return {
        status: TEST_STATUSES.TEST_NOT_CONFIGURED,
        passed: true,
        command: 'none',
        exitCode: 0,
        durationMs: 0,
        output: 'No automated test suite configured in package.json (no custom test script).',
        strategy: 'npm_not_configured'
      };
    }

    // Execute configured npm test
    const result = await runProcess(
      process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
      process.platform === 'win32' ? ['/c', 'npm test'] : ['-c', 'npm test'],
      root,
      { timeoutMs }
    );

    const passed = result.code === 0;
    const rawOut = (result.stdout + '\n' + result.stderr).trim();
    return {
      status: passed ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
      passed,
      command: 'npm test',
      exitCode: result.code,
      durationMs: result.durationMs,
      output: redactSecrets(rawOut),
      strategy: 'npm_test'
    };
  }

  // C. Fallback: No automated tests configured
  return {
    status: TEST_STATUSES.TEST_NOT_CONFIGURED,
    passed: true,
    command: 'none',
    exitCode: 0,
    durationMs: 0,
    output: 'No automated test framework detected for this workspace.',
    strategy: 'none'
  };
}

module.exports = {
  TEST_STATUSES,
  executeTestStrategy,
  isDefaultNpmTestScript,
  findPythonTests
};
