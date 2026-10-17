/**
 * Test Suite: Phase 10.9 P0 Intent Integrity, Workspace Isolation & Execution Repair
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const {
  createUserIntent,
  validatePlanAgainstIntent,
  DELIVERABLE_TYPES
} = require('../src/intent');

const {
  resolveProjectRoots,
  prepareProjectDirectory,
  isPathInsideProject
} = require('../src/project-isolation');

const {
  detectProjectIntelligence
} = require('../src/project-intelligence');

const {
  FullStackValidationAdapter
} = require('../src/validation/fullstack');

const {
  WebValidationAdapter
} = require('../src/validation/web');

const {
  createTaskContract,
  createContractFromPlan
} = require('../src/contract');

const {
  takeWorkspaceSnapshot,
  evaluateScope,
  generateComprehensiveDiff
} = require('../src/scope');

const {
  preflightWorkerCheck
} = require('../src/worker');

const { OrchestrationEngine } = require('../src/engine');
const { AgentRegistry } = require('../src/registry');
const { BaseAgentAdapter } = require('../src/adapters/base');
const { TASK_STATES } = require('../src/state-machine');
const { EVENT_CLASSES, EVENT_TYPES } = require('../src/events');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');

console.log('===============================================================');
console.log(' Phase 10.9 Intent Integrity & Execution Repair Test Suite');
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
  const testRoot = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-9-tests-' + Date.now());
  fs.mkdirSync(testRoot, { recursive: true });

  try {
    // -------------------------------------------------------------------------
    // TEST 1: User Intent Classification
    // -------------------------------------------------------------------------
    await runTest('1. User Intent Classification: detects APPLICATION, frameworks & languages', () => {
      const prompt = 'buatkan aku aplikasi personal finance tracker menggunakan FastAPI backend, React frontend, SQLite database';
      const intent = createUserIntent(prompt, { workspace: testRoot });

      assert.strictEqual(intent.deliverableType, DELIVERABLE_TYPES.APPLICATION);
      assert.ok(intent.frameworks.includes('fastapi'));
      assert.ok(intent.frameworks.includes('react'));
      assert.ok(intent.frameworks.includes('sqlite'));
      assert.ok(intent.languages.includes('python'));
      assert.ok(intent.isMultiFile);

      // Script test
      const scriptIntent = createUserIntent('buatkan aku file .py yang berisi kalkulator + dan - saja', { workspace: testRoot });
      assert.strictEqual(scriptIntent.deliverableType, DELIVERABLE_TYPES.SCRIPT);
      assert.ok(scriptIntent.languages.includes('python'));

      // Documentation test
      const docIntent = createUserIntent('Write documentation and user guide in README.md', { workspace: testRoot });
      assert.strictEqual(docIntent.deliverableType, DELIVERABLE_TYPES.DOCUMENTATION);
    });

    // -------------------------------------------------------------------------
    // TEST 2: Intent Validation Against Contract (Reject Doc-Only Substitution)
    // -------------------------------------------------------------------------
    await runTest('2. Intent Validation: rejects contract-only / doc-only plan for APPLICATION intent', () => {
      const prompt = 'build personal finance tracker with FastAPI and React';
      const intent = createUserIntent(prompt, { workspace: testRoot });

      // Plan specifying only contract file (the exact bug in TASK-1792207599016-pw0n)
      const badPlan = {
        taskId: 'TASK-BAD-1',
        targetFile: 'personal-finance-tracker/implementation-contract.json',
        taskDescription: 'Define contract for personal finance tracker',
        acceptanceCriteria: ['Valid JSON contract'],
        implementationInstructions: 'Write implementation-contract.json'
      };

      const result = validatePlanAgainstIntent(badPlan, intent);
      assert.strictEqual(result.valid, false, 'Contract-only plan MUST be rejected');
      assert.strictEqual(result.code, 'INVALID_PLAN');
      assert.ok(result.errors.some(e => e.includes('non-executable document')));

      // Good plan specifying real code files
      const goodPlan = {
        taskId: 'TASK-GOOD-1',
        targetFile: 'personal-finance-tracker/backend/main.py',
        targetFiles: [
          'personal-finance-tracker/backend/main.py',
          'personal-finance-tracker/backend/database.py',
          'personal-finance-tracker/frontend/src/App.tsx'
        ],
        taskDescription: 'Build personal finance tracker application',
        acceptanceCriteria: ['FastAPI backend running', 'React frontend mounted'],
        implementationInstructions: 'Implement backend and frontend source files'
      };

      const goodResult = validatePlanAgainstIntent(goodPlan, intent);
      assert.strictEqual(goodResult.valid, true, 'Valid code plan MUST be approved');
      assert.strictEqual(goodResult.errors.length, 0);
    });

    // -------------------------------------------------------------------------
    // TEST 3: Project Roots & Directory Isolation
    // -------------------------------------------------------------------------
    await runTest('3. Project Isolation: derives isolated project directory and validates containment', () => {
      const prompt = 'build a personal finance tracker in FastAPI';
      const roots = resolveProjectRoots(testRoot, prompt);

      assert.strictEqual(roots.workspaceRoot, testRoot);
      assert.strictEqual(roots.relativeProjectDir, 'personal-finance-tracker');
      assert.strictEqual(roots.projectRoot, path.join(testRoot, 'personal-finance-tracker'));

      prepareProjectDirectory(roots.projectRoot);
      assert.ok(fs.existsSync(roots.projectRoot), 'Project directory must be created');

      // Test containment
      const insidePath = path.join(roots.projectRoot, 'backend', 'main.py');
      const outsidePath = path.join(testRoot, 'unrelated.js');
      assert.strictEqual(isPathInsideProject(roots.projectRoot, insidePath), true);
      assert.strictEqual(isPathInsideProject(roots.projectRoot, outsidePath), false);
    });

    // -------------------------------------------------------------------------
    // TEST 4: ScopeGuard with Allowed Directories
    // -------------------------------------------------------------------------
    await runTest('4. ScopeGuard: allows file creation within allowedDirectories, rejects outside', () => {
      const ws = path.join(testRoot, 'scope-test-ws');
      fs.mkdirSync(ws, { recursive: true });
      fs.writeFileSync(path.join(ws, 'existing.txt'), 'untouched\n', 'utf8');

      const snapshot = takeWorkspaceSnapshot(ws);

      const contract = createTaskContract({
        taskId: 'TASK-SCOPE-DIRS',
        originalRequest: 'Build personal finance tracker',
        workspaceRoot: ws,
        targetFiles: ['personal-finance-tracker/backend/main.py'],
        allowedDirectories: ['personal-finance-tracker'],
        acceptanceCriteria: ['Must create backend and database'],
        implementationInstructions: 'Create backend files'
      });

      // Worker creates files inside allowed directory
      const appDir = path.join(ws, 'personal-finance-tracker', 'backend');
      fs.mkdirSync(appDir, { recursive: true });
      fs.writeFileSync(path.join(appDir, 'main.py'), '# fastapi\n', 'utf8');
      fs.writeFileSync(path.join(appDir, 'database.py'), '# sqlite\n', 'utf8');

      const evalReport = evaluateScope(ws, snapshot, contract);
      assert.strictEqual(evalReport.valid, true, 'Files within allowedDirectories must be permitted');
      assert.strictEqual(evalReport.violations.length, 0);

      // Now simulate a violation outside allowed directory
      fs.writeFileSync(path.join(ws, 'unauthorized_sibling.js'), 'console.log("evil");\n', 'utf8');
      const evalReportViolation = evaluateScope(ws, snapshot, contract);
      assert.strictEqual(evalReportViolation.valid, false, 'Files outside allowedDirectories must trigger violation');
      assert.ok(evalReportViolation.violations.some(v => v.includes('unauthorized_sibling.js')));
    });

    // -------------------------------------------------------------------------
    // TEST 5: Project Intelligence Incidental File Immunity
    // -------------------------------------------------------------------------
    await runTest('5. Project Intelligence: incidental root index.html does NOT hijack fullstack intent', () => {
      const ws = path.join(testRoot, 'incidental-test-ws');
      fs.mkdirSync(ws, { recursive: true });
      // Create leftover index.html (the exact cause of false web-static-html classification)
      fs.writeFileSync(path.join(ws, 'index.html'), '<html><body>old demo</body></html>', 'utf8');

      const intent = createUserIntent('build personal finance tracker with FastAPI backend and React frontend', { workspace: ws });

      const intel = detectProjectIntelligence(ws, { intent });
      assert.strictEqual(intel.profileId, 'fullstack-fastapi-react', 'Must resolve to fullstack-fastapi-react, NOT web-static-html');
      assert.strictEqual(intel.framework, 'fastapi+react');
    });

    // -------------------------------------------------------------------------
    // TEST 6: FullStackValidationAdapter Acceptance and Rejection
    // -------------------------------------------------------------------------
    await runTest('6. FullStackValidationAdapter: strictly verifies FastAPI, SQLite, and React', async () => {
      const ws = path.join(testRoot, 'fullstack-adapter-ws');
      fs.mkdirSync(ws, { recursive: true });

      const adapter = new FullStackValidationAdapter();
      const contract = createTaskContract({
        taskId: 'TASK-FULLSTACK-TEST',
        originalRequest: 'Build finance tracker',
        workspaceRoot: ws,
        targetFiles: ['personal-finance-tracker/backend/main.py'],
        allowedDirectories: ['personal-finance-tracker'],
        acceptanceCriteria: ['FastAPI backend', 'React frontend', 'SQLite database'],
        implementationInstructions: 'Implement fullstack'
      });

      // 1. Empty workspace fails validation
      const recEmpty = await adapter.validate(ws, contract);
      assert.strictEqual(recEmpty.passed, false);
      assert.ok(recEmpty.output.toLowerCase().includes('fastapi') && recEmpty.output.toLowerCase().includes('missing'));

      // 2. Add complete fullstack application
      const pdir = path.join(ws, 'personal-finance-tracker');
      const bdir = path.join(pdir, 'backend');
      const fdir = path.join(pdir, 'frontend', 'src');
      fs.mkdirSync(bdir, { recursive: true });
      fs.mkdirSync(fdir, { recursive: true });

      fs.writeFileSync(path.join(bdir, 'main.py'), `
from fastapi import FastAPI
app = FastAPI(title="Finance Tracker")

@app.get("/api/health")
def health():
    return {"status": "ok"}
`, 'utf8');

      fs.writeFileSync(path.join(bdir, 'database.py'), `
import sqlite3
def init_db():
    conn = sqlite3.connect("finance.db")
    conn.execute("CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY, amount REAL, category TEXT)")
    conn.commit()
`, 'utf8');

      fs.writeFileSync(path.join(fdir, 'App.tsx'), `
import React from 'react';
export function App() {
  return <div>Personal Finance Tracker</div>;
}
`, 'utf8');

      fs.writeFileSync(path.join(pdir, 'frontend', 'package.json'), JSON.stringify({
        name: "finance-frontend",
        dependencies: { "react": "^18.0.0" }
      }), 'utf8');

      const recComplete = await adapter.validate(ws, contract);
      assert.strictEqual(recComplete.passed, true, 'Complete fullstack project must pass validation');
      assert.ok(recComplete.output.includes('FullStack Validation PASSED'));
    });

    // -------------------------------------------------------------------------
    // TEST 7: WebValidationAdapter Strict Binding
    // -------------------------------------------------------------------------
    await runTest('7. WebValidationAdapter: rejects validating root index.html when not in contract', async () => {
      const ws = path.join(testRoot, 'web-adapter-guard-ws');
      fs.mkdirSync(ws, { recursive: true });
      fs.writeFileSync(path.join(ws, 'index.html'), '<html><body>stale root file</body></html>', 'utf8');

      const webAdapter = new WebValidationAdapter();
      const contract = createTaskContract({
        taskId: 'TASK-WEB-GUARD',
        originalRequest: 'Build python backend',
        workspaceRoot: ws,
        targetFiles: ['backend/main.py'],
        acceptanceCriteria: ['Valid python backend'],
        implementationInstructions: 'Write main.py'
      });

      const rec = await webAdapter.validate(ws, contract);
      assert.strictEqual(rec.passed, false, 'Web adapter must NOT pass an unrelated root index.html');
      assert.ok(rec.output.includes('Web validation rejected'));
    });

    // -------------------------------------------------------------------------
    // TEST 8: Worker Preflight Check
    // -------------------------------------------------------------------------
    await runTest('8. Worker Preflight Check: rejects non-existent executable, accepts valid', () => {
      const ws = path.join(testRoot, 'preflight-ws');
      fs.mkdirSync(ws, { recursive: true });

      const contract = createTaskContract({
        taskId: 'TASK-PREFLIGHT',
        originalRequest: 'Test preflight',
        workspaceRoot: ws,
        targetFiles: ['test.py'],
        acceptanceCriteria: ['test'],
        implementationInstructions: 'test'
      });

      // Dummy worker with non-existent CLI
      const badWorker = { id: 'bad-worker', executable: 'definitely_not_a_real_binary_abc123.exe' };
      const badCheck = preflightWorkerCheck(badWorker, ws, contract);
      assert.strictEqual(badCheck.passed, false);
      assert.ok(badCheck.errors.some(e => e.includes('not found on PATH')));

      // Node or standard executable
      const goodWorker = { id: 'good-worker', executable: 'node' };
      const goodCheck = preflightWorkerCheck(goodWorker, ws, contract);
      assert.strictEqual(goodCheck.passed, true);
      assert.strictEqual(goodCheck.errors.length, 0);
    });

    // -------------------------------------------------------------------------
    // TEST 9: Worker Spawn Error Halts Engine Without Fake Events
    // -------------------------------------------------------------------------
    await runTest('9. Execution Failure Integrity: worker spawn error terminates pipeline immediately', async () => {
      const ws = path.join(testRoot, 'spawn-error-ws');
      fs.mkdirSync(ws, { recursive: true });

      const customRegistry = new AgentRegistry();

      class MockAnalyst extends BaseAgentAdapter {
        constructor() {
          super({ id: 'mock-analyst', name: 'Mock Analyst', supportedRoles: ['analyst', 'orchestrator'], capabilities: ['planning', 'analysis'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executePlan() {
          return {
            taskPlan: {
              taskId: 'TASK-SPAWN-ERR',
              targetFile: 'app.py',
              taskDescription: 'Write app',
              acceptanceCriteria: ['App exists'],
              implementationInstructions: 'Write app.py'
            }
          };
        }
      }

      let workerCalls = 0;
      class FailingWorker extends BaseAgentAdapter {
        constructor() {
          super({ id: 'failing-worker', name: 'Failing Worker', supportedRoles: ['implementer'], capabilities: ['coding', 'file-editing'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executeWork() {
          workerCalls++;
          return {
            exitCode: -1,
            durationMs: 50,
            timedOut: false,
            classification: 'SPAWN_ERROR',
            error: 'Command line length exceeds safe budget (ENAMETOOLONG)'
          };
        }
      }

      class MockReviewer extends BaseAgentAdapter {
        constructor() {
          super({ id: 'mock-reviewer', name: 'Mock Reviewer', supportedRoles: ['reviewer'], capabilities: ['diff-review', 'test-analysis'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executeReview() { return { review: { isApproved: true } }; }
      }

      customRegistry.register(new MockAnalyst());
      customRegistry.register(new FailingWorker());
      customRegistry.register(new MockReviewer());

      const eng = new OrchestrationEngine(customRegistry);
      const created = eng.createTask({
        task: 'Write app in python',
        workspace: ws,
        roles: { orchestrator: 'mock-analyst', analyst: 'mock-analyst', implementer: 'failing-worker', reviewer: 'mock-reviewer' },
        maxRevisions: 2
      });

      const finalStatus = await eng.executeTask(created.id);

      assert.strictEqual(finalStatus.status, TASK_STATES.FAILED);
      assert.strictEqual(finalStatus.error.code, 'WORKER_EXECUTION_FAILED');
      assert.strictEqual(finalStatus.error.classification, 'SPAWN_ERROR');
      // Deterministic spawn failure must NOT retry or consume revision rounds
      assert.strictEqual(workerCalls, 1, 'Spawn error must halt immediately without blind retries');

      // Verify no fake TOOL_ACTIVITY was recorded
      const events = eng.getTaskStatus(created.id).events;
      const fakeToolEvents = events.filter(e => e.eventType === EVENT_CLASSES.TOOL_ACTIVITY);
      assert.strictEqual(fakeToolEvents.length, 0, 'No TOOL_ACTIVITY events should be emitted on worker failure');
    });

    // -------------------------------------------------------------------------
    // TEST 10: Analyst Replanning Loop (Bounded, 2 attempts max)
    // -------------------------------------------------------------------------
    await runTest('10. Analyst Replanning Loop: rejects contract-only plan and accepts revised code plan', async () => {
      const ws = path.join(testRoot, 'replan-ws');
      fs.mkdirSync(ws, { recursive: true });

      const customRegistry = new AgentRegistry();

      let planCallCount = 0;
      class ReplanningAnalyst extends BaseAgentAdapter {
        constructor() {
          super({ id: 'replan-analyst', name: 'Replanning Analyst', supportedRoles: ['analyst', 'orchestrator'], capabilities: ['planning', 'analysis'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executePlan() {
          planCallCount++;
          if (planCallCount === 1) {
            // First attempt: returns contract only
            return {
              taskPlan: {
                taskId: 'TASK-REPLAN-1',
                targetFile: 'personal-finance-tracker/implementation-contract.json',
                taskDescription: 'Write contract document',
                acceptanceCriteria: ['Valid JSON'],
                implementationInstructions: 'Write implementation-contract.json'
              }
            };
          } else {
            // Second attempt: corrected plan with code files
            return {
              taskPlan: {
                taskId: 'TASK-REPLAN-1',
                targetFile: 'personal-finance-tracker/backend/main.py',
                targetFiles: [
                  'personal-finance-tracker/backend/main.py',
                  'personal-finance-tracker/frontend/src/App.tsx'
                ],
                allowedDirectories: ['personal-finance-tracker'],
                taskDescription: 'Build application code',
                acceptanceCriteria: ['FastAPI backend', 'React frontend'],
                implementationInstructions: 'Write main.py and App.tsx'
              }
            };
          }
        }
        async executeVerification() {
          return { verification: { verdict: 'ALIGNED', aligned: true } };
        }
      }

      class SuccessWorker extends BaseAgentAdapter {
        constructor() {
          super({ id: 'success-worker', name: 'Success Worker', supportedRoles: ['implementer'], capabilities: ['coding', 'file-editing'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executeWork(plan, workspace) {
          const bdir = path.join(workspace, 'personal-finance-tracker', 'backend');
          const fdir = path.join(workspace, 'personal-finance-tracker', 'frontend', 'src');
          fs.mkdirSync(bdir, { recursive: true });
          fs.mkdirSync(fdir, { recursive: true });
          fs.writeFileSync(path.join(bdir, 'main.py'), 'from fastapi import FastAPI\napp = FastAPI()\n', 'utf8');
          fs.writeFileSync(path.join(bdir, 'database.py'), 'import sqlite3\n', 'utf8');
          fs.writeFileSync(path.join(fdir, 'App.tsx'), 'export function App() {}\n', 'utf8');
          return { exitCode: 0, durationMs: 100, timedOut: false };
        }
      }

      class ApprovingReviewer extends BaseAgentAdapter {
        constructor() {
          super({ id: 'approving-reviewer', name: 'Approving Reviewer', supportedRoles: ['reviewer'], capabilities: ['diff-review', 'test-analysis'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executeReview() {
          return { review: { isApproved: true, reviewStatus: 'PASSED', qaVerdict: 'Approved' } };
        }
      }

      customRegistry.register(new ReplanningAnalyst());
      customRegistry.register(new SuccessWorker());
      customRegistry.register(new ApprovingReviewer());

      const eng = new OrchestrationEngine(customRegistry);
      const created = eng.createTask({
        task: 'build personal finance tracker application with FastAPI and React',
        workspace: ws,
        roles: { orchestrator: 'replan-analyst', analyst: 'replan-analyst', implementer: 'success-worker', reviewer: 'approving-reviewer' },
        maxRevisions: 1
      });

      const finalStatus = await eng.executeTask(created.id);

      assert.strictEqual(planCallCount, 2, 'Analyst should have been prompted to replan once after contract-only rejection');
      assert.strictEqual(finalStatus.status, TASK_STATES.COMPLETED);
    });

    // -------------------------------------------------------------------------
    // TEST 11: End-to-End Positive: Personal Finance Tracker Full Workflow
    // -------------------------------------------------------------------------
    await runTest('11. End-to-End Positive: Personal Finance Tracker completes with fullstack validation & QA approval', async () => {
      const ws = path.join(testRoot, 'e2e-finance-ws');
      fs.mkdirSync(ws, { recursive: true });

      const customRegistry = new AgentRegistry();

      class E2EAnalyst extends BaseAgentAdapter {
        constructor() {
          super({ id: 'e2e-analyst', name: 'E2E Analyst', supportedRoles: ['analyst', 'orchestrator'], capabilities: ['planning', 'analysis'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executePlan() {
          return {
            taskPlan: {
              taskId: 'TASK-E2E-FINANCE',
              targetFile: 'personal-finance-tracker/backend/main.py',
              targetFiles: [
                'personal-finance-tracker/backend/main.py',
                'personal-finance-tracker/backend/database.py',
                'personal-finance-tracker/frontend/src/App.tsx'
              ],
              allowedDirectories: ['personal-finance-tracker'],
              taskDescription: 'Develop personal finance tracker fullstack application',
              acceptanceCriteria: [
                'FastAPI backend with endpoints for transactions',
                'SQLite database schema for income and expense records',
                'React frontend interface with transaction ledger component'
              ],
              implementationInstructions: 'Implement backend and frontend source files under personal-finance-tracker/'
            }
          };
        }
        async executeVerification() {
          return {
            verification: {
              verdict: 'ALIGNED',
              aligned: true,
              decisionExplanation: {
                summary: 'All fullstack criteria satisfied',
                rationale: 'Backend, database, and frontend components created accurately.',
                confidenceScore: 0.98
              }
            }
          };
        }
      }

      class E2EWorker extends BaseAgentAdapter {
        constructor() {
          super({ id: 'e2e-worker', name: 'E2E Worker', supportedRoles: ['implementer'], capabilities: ['coding', 'file-editing'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executeWork(plan, workspace) {
          const appDir = path.join(workspace, 'personal-finance-tracker');
          const bDir = path.join(appDir, 'backend');
          const fDir = path.join(appDir, 'frontend', 'src');
          fs.mkdirSync(bDir, { recursive: true });
          fs.mkdirSync(fDir, { recursive: true });

          fs.writeFileSync(path.join(bDir, 'main.py'), `
from fastapi import FastAPI
app = FastAPI(title="Personal Finance Tracker")

@app.get("/api/transactions")
def get_transactions():
    return [{"id": 1, "amount": 100.0, "category": "Salary"}]
`, 'utf8');

          fs.writeFileSync(path.join(bDir, 'database.py'), `
import sqlite3
def get_db():
    conn = sqlite3.connect("finance.db")
    conn.execute("CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY, amount REAL, category TEXT)")
    return conn
`, 'utf8');

          fs.writeFileSync(path.join(fDir, 'App.tsx'), `
import React, { useState } from 'react';
export function App() {
  const [balance, setBalance] = useState(100);
  return <div className="tracker">Personal Finance Tracker: $\{balance\}</div>;
}
`, 'utf8');

          fs.writeFileSync(path.join(appDir, 'frontend', 'package.json'), JSON.stringify({
            name: "finance-frontend",
            dependencies: { "react": "^18.0.0" }
          }), 'utf8');

          return { exitCode: 0, durationMs: 150, timedOut: false };
        }
      }

      class E2EReviewer extends BaseAgentAdapter {
        constructor() {
          super({ id: 'e2e-reviewer', name: 'E2E Reviewer', supportedRoles: ['reviewer'], capabilities: ['diff-review', 'test-analysis'] });
        }
        async checkReadiness() { return { ready: true }; }
        async executeReview() {
          return {
            review: {
              isApproved: true,
              reviewStatus: 'PASSED',
              qaVerdict: 'Application implementation is complete, well-isolated, and meets all criteria.'
            }
          };
        }
      }

      customRegistry.register(new E2EAnalyst());
      customRegistry.register(new E2EWorker());
      customRegistry.register(new E2EReviewer());

      const eng = new OrchestrationEngine(customRegistry);
      const created = eng.createTask({
        task: 'buatkan aku aplikasi personal finance tracker menggunakan FastAPI backend, React frontend, SQLite database',
        workspace: ws,
        roles: { orchestrator: 'e2e-analyst', analyst: 'e2e-analyst', implementer: 'e2e-worker', reviewer: 'e2e-reviewer' },
        maxRevisions: 2
      });

      assert.strictEqual(created.userIntent.deliverableType, DELIVERABLE_TYPES.APPLICATION);
      assert.strictEqual(created.projectIntelligence.profileId, 'fullstack-fastapi-react');

      const finalStatus = await eng.executeTask(created.id);

      assert.strictEqual(finalStatus.status, TASK_STATES.COMPLETED, 'Task must complete with COMPLETED state');
      assert.strictEqual(finalStatus.error, null);
      assert.ok(fs.existsSync(path.join(ws, 'personal-finance-tracker', 'backend', 'main.py')));
      assert.ok(fs.existsSync(path.join(ws, 'personal-finance-tracker', 'backend', 'database.py')));
      assert.ok(fs.existsSync(path.join(ws, 'personal-finance-tracker', 'frontend', 'src', 'App.tsx')));
    });

  } finally {
    try {
      fs.rmSync(testRoot, { recursive: true, force: true });
    } catch {}
  }

  console.log('---------------------------------------------------------------');
  console.log(` Test Summary: ${passedTests} passed, 0 failed`);
  console.log('---------------------------------------------------------------');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
