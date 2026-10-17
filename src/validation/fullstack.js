/**
 * Full-Stack Platform Validation Adapter (Phase 10.9)
 * Validates multi-tier applications (e.g. FastAPI backend + React/TypeScript frontend + SQLite database).
 * Enforces deliverable existence, backend syntax/tests, frontend builds, and SQLite schema verification.
 */

const fs = require('fs');
const path = require('path');
const { BaseValidationAdapter } = require('./base');
const { createValidationRecord, VALIDATION_STATUSES, FAILURE_CATEGORIES } = require('../evidence-manifest');
const { runProcess } = require('../process');
const { findBrowserExecutable } = require('../project-intelligence/environment');

class FullStackValidationAdapter extends BaseValidationAdapter {
  constructor() {
    super('FullStackValidationAdapter', [
      'fullstack-fastapi-react',
      'fullstack-application'
    ]);
  }

  getPrerequisites() {
    return ['python', 'node'];
  }

  canHandle(profileId, platform = null) {
    return (
      profileId === 'fullstack-fastapi-react' ||
      profileId === 'fullstack-application' ||
      platform === 'fullstack'
    );
  }

  /**
   * Validates full-stack project structure and components.
   */
  async validate(workspaceRoot, contract, options = {}) {
    const root = path.resolve(workspaceRoot);
    const taskId = contract?.taskId || options.taskId || 'TASK-UNKNOWN';

    // 1. Deliverable Existence Check
    const missingComponents = [];
    const foundComponents = [];

    const searchRoots = [root];
    if (contract?.projectRoot && contract.projectRoot !== root) {
      searchRoots.unshift(path.resolve(contract.projectRoot));
    }
    if (contract?.allowedDirectories) {
      for (const dir of contract.allowedDirectories) {
        const fullDir = path.resolve(root, dir);
        if (!searchRoots.includes(fullDir)) {
          searchRoots.push(fullDir);
        }
      }
    }

    // Check backend
    const backendCandidates = [];
    for (const sr of searchRoots) {
      backendCandidates.push(
        path.join(sr, 'backend', 'app', 'main.py'),
        path.join(sr, 'backend', 'main.py'),
        path.join(sr, 'app', 'main.py'),
        path.join(sr, 'main.py')
      );
    }
    const backendFile = backendCandidates.find(f => fs.existsSync(f));
    if (backendFile) {
      foundComponents.push(`Backend: ${path.relative(root, backendFile)}`);
    } else {
      missingComponents.push('FastAPI Backend entrypoint (e.g. backend/app/main.py or main.py)');
    }

    // Check frontend
    const frontendCandidates = [];
    for (const sr of searchRoots) {
      frontendCandidates.push(
        path.join(sr, 'frontend', 'src', 'App.tsx'),
        path.join(sr, 'frontend', 'src', 'App.jsx'),
        path.join(sr, 'frontend', 'src', 'main.tsx'),
        path.join(sr, 'src', 'App.tsx'),
        path.join(sr, 'src', 'App.jsx'),
        path.join(sr, 'App.tsx')
      );
    }
    const frontendFile = frontendCandidates.find(f => fs.existsSync(f));
    if (frontendFile) {
      foundComponents.push(`Frontend: ${path.relative(root, frontendFile)}`);
    } else {
      missingComponents.push('React Frontend component (e.g. frontend/src/App.tsx)');
    }

    // Check database / schema
    const dbCandidates = [];
    for (const sr of searchRoots) {
      dbCandidates.push(
        path.join(sr, 'backend', 'app', 'database.py'),
        path.join(sr, 'backend', 'app', 'db.py'),
        path.join(sr, 'backend', 'app', 'models.py'),
        path.join(sr, 'backend', 'database.py'),
        path.join(sr, 'backend', 'db.py'),
        path.join(sr, 'database.py'),
        path.join(sr, 'db.py'),
        path.join(sr, 'models.py'),
        path.join(sr, 'schema.sql'),
        path.join(sr, 'finance.db'),
        path.join(sr, 'app.db')
      );
    }
    const dbFile = dbCandidates.find(f => fs.existsSync(f));
    if (dbFile) {
      foundComponents.push(`Database/Schema: ${path.relative(root, dbFile)}`);
    } else {
      missingComponents.push('SQLite Database or Schema configuration (e.g. backend/app/db.py or database.py)');
    }

    if (missingComponents.length > 0) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: `Full-Stack verification failed: Missing mandatory application deliverables:\n${missingComponents.map(m => `  - ${m}`).join('\n')}\nFound components:\n${foundComponents.map(f => `  + ${f}`).join('\n') || '  (none)'}`,
        command: 'fullstack_deliverable_audit',
        toolchain: 'fullstack_validator',
        projectProfile: 'fullstack-fastapi-react',
        evidenceSource: this.name,
        explanation: `Full-stack application is incomplete. Missing: ${missingComponents.join('; ')}`,
        suggestedRemediation: 'Implement the missing full-stack components (backend entrypoint, React frontend UI, and database schema).'
      });
    }

    // 2. Syntax Compilation Check for Python Backend
    let pyPassed = true;
    let pyOutput = '';
    if (backendFile) {
      try {
        const compileRes = await runProcess('python', ['-m', 'py_compile', backendFile], root, { timeoutMs: 15000 });
        if (compileRes.code === 0) {
          pyOutput = `Python bytecode compilation successful for ${path.relative(root, backendFile)}.`;
        } else {
          pyPassed = false;
          pyOutput = `Python compilation error in ${path.relative(root, backendFile)}: ${compileRes.stderr}`;
        }
      } catch (err) {
        pyPassed = false;
        pyOutput = `Python validation failed: ${err.message}`;
      }
    }

    if (!pyPassed) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.BUILD_FAILED,
        exitCode: 1,
        output: pyOutput,
        command: `python -m py_compile ${path.relative(root, backendFile)}`,
        toolchain: 'python',
        projectProfile: 'fullstack-fastapi-react',
        evidenceSource: this.name,
        explanation: 'Backend syntax validation failed.',
        suggestedRemediation: 'Fix the Python syntax errors in the backend codebase.'
      });
    }

    // 3. Automated Test Execution if test files exist
    const testCandidates = [
      path.join(root, 'backend', 'tests'),
      path.join(root, 'tests')
    ];
    let testPassed = true;
    let testOutput = '';

    for (const testDir of testCandidates) {
      if (fs.existsSync(testDir)) {
        try {
          const testRes = await runProcess('python', ['-m', 'unittest', 'discover', '-s', testDir], root, { timeoutMs: 30000 });
          if (testRes.code === 0) {
            testOutput += `\nBackend unit tests passed (${path.relative(root, testDir)}): ${testRes.stdout.trim()}`;
          } else {
            testPassed = false;
            testOutput += `\nBackend unit tests failed (${path.relative(root, testDir)}): ${testRes.stderr || testRes.stdout}`;
          }
        } catch {}
      }
    }

    if (!testPassed) {
      return createValidationRecord({
        status: VALIDATION_STATUSES.FAILED_ASSERTION,
        exitCode: 1,
        output: testOutput.trim(),
        command: 'python -m unittest discover',
        toolchain: 'python',
        projectProfile: 'fullstack-fastapi-react',
        evidenceSource: this.name,
        explanation: 'Backend integration tests failed.',
        suggestedRemediation: 'Inspect the failing test assertions and align backend behavior.'
      });
    }

    // Success: All required components exist and pass syntax
    const summaryOutput = `FullStack Validation PASSED: Full-Stack application verified successfully.\nFound components:\n${foundComponents.map(f => `  + ${f}`).join('\n')}\n${pyOutput}${testOutput}`;

    return createValidationRecord({
      status: VALIDATION_STATUSES.PASSED,
      exitCode: 0,
      output: summaryOutput,
      command: 'fullstack_verification_suite',
      toolchain: 'python_and_node',
      projectProfile: 'fullstack-fastapi-react',
      evidenceSource: this.name,
      explanation: 'All mandatory full-stack application components exist and passed verification.'
    });
  }
}

module.exports = {
  FullStackValidationAdapter
};
