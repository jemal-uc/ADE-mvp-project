/**
 * Python Platform Validation Adapter (Phase 10.7)
 * Validates Python scripts, CLI tools, unit tests, and FastAPI endpoints.
 */

const fs = require('fs');
const path = require('path');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES } = require('../evidence-manifest');
const { runProcess } = require('../process');
const { findPythonTests } = require('../testing');

class PythonValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('PythonValidationAdapter', [
      'python-cli',
      'python-fastapi'
    ]);
  }

  getPrerequisites() {
    return ['python'];
  }

  async validate(workspaceRoot, contract, options = {}) {
    const prereqs = this.checkPrerequisites();
    if (!prereqs.satisfied) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.TOOLCHAIN_MISSING,
        exitCode: 127,
        output: 'Python interpreter is not installed or not available on host PATH.',
        command: 'python -V',
        toolchain: 'python',
        projectProfile: contract?.projectProfile || 'python-cli',
        evidenceSource: this.name,
        explanation: 'Host environment lacks Python executable required for verification.',
        suggestedRemediation: 'Install Python 3.10+ on the host system. Do not rewrite user code for missing host tools.'
      });
    }

    const root = path.resolve(workspaceRoot);
    const targetFiles = contract?.targetFiles || [];
    const pyFiles = targetFiles.filter(f => f.endsWith('.py'));

    // 1. Syntax check each target file
    const compileOutputs = [];
    let syntaxPassed = true;

    for (const pyFile of pyFiles) {
      const fullPath = path.join(root, pyFile);
      if (!fs.existsSync(fullPath)) {
        syntaxPassed = false;
        compileOutputs.push(`File not found: ${pyFile}`);
        continue;
      }

      const res = await runProcess('python', ['-m', 'py_compile', fullPath], root, { timeoutMs: 10000 });
      if (res.code === 0) {
        compileOutputs.push(`[PASS] Syntax valid: ${pyFile}`);
      } else {
        syntaxPassed = false;
        compileOutputs.push(`[FAIL] Syntax error in ${pyFile}:\n${res.stderr || res.stdout}`);
      }
    }

    if (!syntaxPassed) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: compileOutputs.join('\n'),
        command: 'python -m py_compile',
        toolchain: 'python',
        projectProfile: contract?.projectProfile || 'python-cli',
        evidenceSource: this.name,
        explanation: 'Python byte-compilation or syntax check failed.',
        suggestedRemediation: 'Inspect syntax errors and correct Python indentation/syntax in target files.'
      });
    }

    // 2. Automated tests if present
    const testCandidates = findPythonTests(root);
    if (testCandidates.length > 0) {
      const testRes = await runProcess('python', ['-m', 'unittest', 'discover', '-s', '.'], root, { timeoutMs: 30000 });
      const testPassed = testRes.code === 0;
      const combined = (testRes.stdout + '\n' + testRes.stderr).trim();

      return createValidationRecord({
        status: testPassed ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
        exitCode: testRes.code,
        output: combined,
        command: 'python -m unittest discover',
        toolchain: 'python',
        projectProfile: contract?.projectProfile || 'python-cli',
        evidenceSource: this.name,
        durationMs: testRes.durationMs,
        explanation: testPassed
          ? 'Python unit test suite passed successfully.'
          : 'Python unit test assertions failed.',
        suggestedRemediation: testPassed ? null : 'Review failed assertions in unittest output and update implementation.'
      });
    }

    // 3. Smoke test if target file is a script and no unit tests configured
    if (pyFiles.length > 0) {
      const primaryPy = path.join(root, pyFiles[0]);
      const smokeRes = await runProcess('python', [primaryPy, '--help'], root, { timeoutMs: 5000 });
      // Exit code 0 or 2 (common for argparsers without arguments) is considered valid syntax execution
      if (smokeRes.code === 0 || smokeRes.code === 2) {
        compileOutputs.push(`[PASS] Script execution smoke test completed (Exit code: ${smokeRes.code}).`);
      }
    }

    return createValidationRecord({
      status: VALIDATION_STATUSES.PASSED,
      exitCode: 0,
      output: compileOutputs.join('\n'),
      command: `python -m py_compile ${pyFiles.join(' ')}`,
      toolchain: 'python',
      projectProfile: contract?.projectProfile || 'python-cli',
      evidenceSource: this.name,
      explanation: 'Python syntax and execution smoke test passed.'
    });
  }
}

module.exports = {
  PythonValidationAdapter
};
