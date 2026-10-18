/**
 * Phase 10.11.3 Acceptance & Regression Test Suite
 * Validation Evidence Integrity, Revalidation & Completion Gate Consistency
 *
 * Tests:
 * 1. Canonical ValidationResult Model & Distinct Classifications
 * 2. Command Provenance Detection (EXPLICIT_USER_COMMAND, INHERITED_UI_DEFAULT, etc.)
 * 3. Legacy Command Warning & Effective Validation Policy Resolution
 * 4. CompletionGateEvaluator: Mandatory Test Passing
 * 5. CompletionGateEvaluator: Mandatory Test Failing Rejection
 * 6. CompletionGateEvaluator: Environment Error (Exit 1 Missing package.json) Rejection
 * 7. Non-Overridable Integrity: Analyst ALIGNED Cannot Override Failed Test
 * 8. Non-Overridable Integrity: QA APPROVED Cannot Override Failed Test
 * 9. Historical Task Inconsistency Reconciliation (CURRENT_VERIFICATION_INCONSISTENT)
 * 10. Enhanced HTML Document Validation (Doctype, Charset, Title, Viewport, #anchors, Script syntax)
 * 11. SQLite Persistence: validation_runs and validation_policies tables & CRUD
 * 12. SQLite Persistence: Single-Use Revalidation Confirmation Tokens
 * 13. Revalidation Coordinator: Safe Preview with Single-Use Token & File Hashes
 * 14. Revalidation Coordinator: Confirmation Execution & Zero Source Code Modification
 * 15. Revalidation Coordinator: Workspace Concurrency Lock Enforcement
 * 16. Fastify API: Validation History, Policy Preview/Confirm & Verification Assessment Endpoints
 * 17. Target Task Forensic Validation: Live Reconciled Evaluation of TASK-1792291284995-1rsc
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
  insertValidationRun,
  getValidationRuns,
  getLatestValidationRun,
  insertValidationPolicy,
  getValidationPolicies,
  getLatestValidationPolicy,
  createRevalidationConfirmationToken,
  verifyAndConsumeRevalidationToken
} = require('../src/db');
const {
  createValidationResult,
  VALIDATION_CLASSIFICATIONS,
  classifyExitCode
} = require('../src/validation/result-model');
const {
  COMMAND_PROVENANCE,
  EFFECTIVE_STRATEGIES,
  detectCommandProvenance,
  resolveEffectiveValidationPolicy
} = require('../src/validation/policy');
const {
  CompletionGateEvaluator,
  COMPLETION_GATE_STATUS,
  VERIFICATION_ASSESSMENT
} = require('../src/completion-gate');
const { RevalidationCoordinator } = require('../src/validation/revalidation-coordinator');
const { executeHtmlValidation } = require('../src/testing');
const { defaultWorkspaceLockManager } = require('../src/workspace-lock');

async function runTests() {
  console.log('========================================================================');
  console.log('  PHASE 10.11.3: VALIDATION INTEGRITY, REVALIDATION & COMPLETION GATES');
  console.log('========================================================================');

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

  const evaluator = new CompletionGateEvaluator();
  const coordinator = new RevalidationCoordinator({
    workspaceLockManager: defaultWorkspaceLockManager,
    completionGateEvaluator: evaluator
  });

  // Test temporary directory
  const testDir = path.join(ALLOWED_SANDBOX_ROOT, 'test_phase_10_11_3_' + Date.now());
  fs.mkdirSync(testDir, { recursive: true });
  fs.writeFileSync(path.join(testDir, 'index.html'), '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Test</title></head><body><h1>Hello</h1></body></html>', 'utf8');

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Canonical ValidationResult Model
    // -------------------------------------------------------------------------
    console.log('\n[Test 1] Canonical ValidationResult Model & Classifications');
    {
      const resPass = createValidationResult({
        taskId: 'TASK-TEST-1',
        strategy: EFFECTIVE_STRATEGIES.HTML_DOCUMENT_VALIDATION,
        command: 'internal_html_validator',
        exitCode: 0,
        durationMs: 45,
        classification: VALIDATION_CLASSIFICATIONS.PASSED,
        output: 'All HTML checks passed'
      });

      assert.strictEqual(resPass.passed, true);
      assert.strictEqual(resPass.classification, VALIDATION_CLASSIFICATIONS.PASSED);
      assert.strictEqual(resPass.exitCode, 0);
      assert(resPass.runId.startsWith('VRUN-'));

      const resEnvErr = createValidationResult({
        taskId: 'TASK-TEST-1',
        strategy: EFFECTIVE_STRATEGIES.NPM_TEST,
        command: 'npm test',
        exitCode: 1,
        durationMs: 30,
        classification: VALIDATION_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR,
        output: 'npm error enoent ENOENT: no such file or directory, open package.json',
        failureReason: 'Missing package.json in workspace'
      });

      assert.strictEqual(resEnvErr.passed, false);
      assert.strictEqual(resEnvErr.classification, VALIDATION_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR);
      assert.strictEqual(resEnvErr.exitCode, 1);
      assert.strictEqual(resEnvErr.failureReason, 'Missing package.json in workspace');

      console.log('  ✓ ValidationResult correctly instantiates canonical schema and distinct classifications');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 2: Command Provenance Detection
    // -------------------------------------------------------------------------
    console.log('\n[Test 2] Command Provenance Detection');
    {
      const provExplicit = detectCommandProvenance({
        testCmd: 'npm test',
        prompt: 'Build landing page and run npm test to verify'
      });
      assert.strictEqual(provExplicit, COMMAND_PROVENANCE.EXPLICIT_USER_COMMAND);

      const provInherited = detectCommandProvenance({
        testCmd: 'npm test',
        workspace: testDir,
        prompt: 'Build landing page perushaan'
      }, {
        userIntent: { deliverableType: 'STATIC_WEBSITE' }
      });
      assert.strictEqual(provInherited, COMMAND_PROVENANCE.INHERITED_UI_DEFAULT);

      const provGenerated = detectCommandProvenance({
        testCmd: '',
        prompt: 'Build python tool'
      });
      assert.strictEqual(provGenerated, COMMAND_PROVENANCE.GENERATED_AUTOMATICALLY);

      console.log('  ✓ Provenance detection cleanly distinguishes explicit user commands from inherited UI defaults');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 3: Legacy Command Warning & Effective Policy Resolution
    // -------------------------------------------------------------------------
    console.log('\n[Test 3] Legacy Command Incompatibility Guard & Policy Resolution');
    {
      const dummyTask = {
        id: 'TASK-STATIC-HTML-1',
        workspace: testDir,
        testCmd: 'npm test'
      };
      const dummyContract = {
        projectProfile: 'web-static-html',
        targetFiles: ['index.html'],
        userIntent: { deliverableType: 'STATIC_WEBSITE' }
      };

      const policy = resolveEffectiveValidationPolicy(dummyTask, dummyContract);
      assert.strictEqual(policy.isLegacyIncompatible, true);
      assert(policy.warning.includes('npm test'));
      assert(policy.availableOptions.some(opt => opt.targetStrategy === EFFECTIVE_STRATEGIES.HTML_DOCUMENT_VALIDATION));

      console.log('  ✓ Correctly flags legacy npm test on static HTML without package.json as incompatible');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 4: CompletionGateEvaluator: Mandatory Test Passing
    // -------------------------------------------------------------------------
    console.log('\n[Test 4] CompletionGateEvaluator: Mandatory Test Passing');
    {
      const evalRes = evaluator.evaluate({
        workspace: testDir,
        taskStatus: 'REVIEWING',
        testEvidence: { passed: true, exitCode: 0, status: 'PASSED' },
        analystVerification: { aligned: true, verdict: 'ALIGNED' },
        qaReview: { isApproved: true, qaVerdict: 'APPROVED' },
        deliverableFiles: ['index.html']
      });

      assert.strictEqual(evalRes.canComplete, true);
      assert.strictEqual(evalRes.gateStatus, COMPLETION_GATE_STATUS.PASSED);
      assert.strictEqual(evalRes.isTechnicallyVerified, true);
      assert.strictEqual(evalRes.isConsistent, true);

      console.log('  ✓ Evaluator permits completion when test, analyst, and QA all pass');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 5: CompletionGateEvaluator: Mandatory Test Failing
    // -------------------------------------------------------------------------
    console.log('\n[Test 5] CompletionGateEvaluator: Mandatory Test Failing');
    {
      const evalRes = evaluator.evaluate({
        workspace: testDir,
        taskStatus: 'REVIEWING',
        testEvidence: { passed: false, exitCode: 1, status: 'TEST_FAILED' },
        analystVerification: { aligned: true, verdict: 'ALIGNED' },
        qaReview: { isApproved: true, qaVerdict: 'APPROVED' },
        deliverableFiles: ['index.html']
      });

      assert.strictEqual(evalRes.canComplete, false);
      assert.strictEqual(evalRes.gateStatus, COMPLETION_GATE_STATUS.MANDATORY_TEST_FAILED);
      assert.strictEqual(evalRes.isTechnicallyVerified, false);

      console.log('  ✓ Evaluator strictly blocks completion when mandatory test fails');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 6: CompletionGateEvaluator: Environment Error (Missing package.json)
    // -------------------------------------------------------------------------
    console.log('\n[Test 6] CompletionGateEvaluator: Environment Error');
    {
      const evalRes = evaluator.evaluate({
        workspace: testDir,
        taskStatus: 'REVIEWING',
        testEvidence: { passed: false, exitCode: 1, status: 'TEST_ENVIRONMENT_ERROR', output: 'package.json not found' },
        analystVerification: { aligned: true, verdict: 'ALIGNED' },
        qaReview: { isApproved: true, qaVerdict: 'APPROVED' },
        deliverableFiles: ['index.html']
      });

      assert.strictEqual(evalRes.canComplete, false);
      assert.strictEqual(evalRes.gateStatus, COMPLETION_GATE_STATUS.VALIDATION_ENVIRONMENT_ERROR);
      assert.strictEqual(evalRes.isTechnicallyVerified, false);

      console.log('  ✓ Evaluator blocks completion when validation environment error occurs');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 7: Non-Overridable Integrity: Analyst ALIGNED Cannot Override
    // -------------------------------------------------------------------------
    console.log('\n[Test 7] Non-Overridable Integrity: Analyst ALIGNED Cannot Override');
    {
      const evalRes = evaluator.evaluate({
        workspace: testDir,
        taskStatus: 'COMPLETED',
        testEvidence: { passed: false, exitCode: 1, status: 'TEST_ENVIRONMENT_ERROR' },
        analystVerification: { aligned: true, verdict: 'ALIGNED', confidenceScore: 1.0 },
        qaReview: { isApproved: true, qaVerdict: 'APPROVED' },
        deliverableFiles: ['index.html']
      });

      assert.strictEqual(evalRes.isTechnicallyVerified, false);
      assert.strictEqual(evalRes.status, VERIFICATION_ASSESSMENT.CURRENT_VERIFICATION_INCONSISTENT);
      assert.strictEqual(evalRes.actionRequired, 'REVALIDATION_REQUIRED');

      console.log('  ✓ Analyst ALIGNED verdict cannot override failed test evidence');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 8: Non-Overridable Integrity: QA APPROVED Cannot Override
    // -------------------------------------------------------------------------
    console.log('\n[Test 8] Non-Overridable Integrity: QA APPROVED Cannot Override');
    {
      const evalRes = evaluator.evaluate({
        workspace: testDir,
        taskStatus: 'COMPLETED',
        testEvidence: { passed: false, exitCode: 1, status: 'TEST_FAILED' },
        analystVerification: { aligned: false, verdict: 'MISMATCH' },
        qaReview: { isApproved: true, qaVerdict: 'APPROVED' },
        deliverableFiles: ['index.html']
      });

      assert.strictEqual(evalRes.canComplete, false);
      assert.strictEqual(evalRes.isTechnicallyVerified, false);
      assert.strictEqual(evalRes.status, VERIFICATION_ASSESSMENT.CURRENT_VERIFICATION_INCONSISTENT);

      console.log('  ✓ QA APPROVED verdict cannot override failed test evidence');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 9: Historical Task Inconsistency Reconciliation
    // -------------------------------------------------------------------------
    console.log('\n[Test 9] Historical Task Inconsistency Reconciliation');
    {
      // An existing historical task recorded as COMPLETED, but testResults reported exit 1
      const historicalTask = {
        id: 'TASK-HISTORICAL-1',
        status: 'COMPLETED',
        workspace: testDir,
        testResults: {
          command: 'npm test',
          exitCode: 1,
          passed: false,
          status: 'TEST_ENVIRONMENT_ERROR'
        },
        analystVerification: { aligned: true, verdict: 'ALIGNED' },
        review: { isApproved: true, qaVerdict: 'APPROVED' }
      };

      const assessment = evaluator.evaluateHistoricalTask(historicalTask);
      assert.strictEqual(assessment.isConsistent, false);
      assert.strictEqual(assessment.status, VERIFICATION_ASSESSMENT.CURRENT_VERIFICATION_INCONSISTENT);
      assert.strictEqual(assessment.actionRequired, 'REVALIDATION_REQUIRED');
      assert.strictEqual(assessment.gateStatus, COMPLETION_GATE_STATUS.VALIDATION_ENVIRONMENT_ERROR);

      console.log('  ✓ Historical task evaluated truthfully as CURRENT_VERIFICATION_INCONSISTENT without rewriting database status');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 10: Enhanced HTML Document Validation
    // -------------------------------------------------------------------------
    console.log('\n[Test 10] Enhanced HTML Document Validation');
    {
      const htmlDir = path.join(testDir, 'html_project');
      fs.mkdirSync(htmlDir, { recursive: true });

      // 1. Valid HTML file
      const validHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Landing Page Perusahaan</title>
</head>
<body>
  <header>
    <a href="#about">About</a>
    <a href="#contact">Contact</a>
  </header>
  <main>
    <h1>Selamat Datang</h1>
    <section id="about">Tentang Kami</section>
    <section id="contact">Kontak Kami</section>
  </main>
  <script>
    console.log('Script loaded successfully');
  </script>
</body>
</html>`;
      fs.writeFileSync(path.join(htmlDir, 'index.html'), validHtml, 'utf8');

      const validResult = await executeHtmlValidation(htmlDir, ['index.html']);
      assert.strictEqual(validResult.passed, true);
      assert.strictEqual(validResult.exitCode, 0);
      assert.strictEqual(validResult.classification, VALIDATION_CLASSIFICATIONS.PASSED);

      // 2. Broken internal anchor HTML
      const brokenHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Broken Page</title>
</head>
<body>
  <a href="#nonexistent-section">Broken Link</a>
  <h1>Heading</h1>
</body>
</html>`;
      fs.writeFileSync(path.join(htmlDir, 'broken.html'), brokenHtml, 'utf8');
      const brokenResult = await executeHtmlValidation(htmlDir, ['broken.html']);
      assert.strictEqual(brokenResult.passed, false);
      assert.strictEqual(brokenResult.exitCode, 1);
      assert(brokenResult.output.includes('Target id="nonexistent-section" does not exist'));

      console.log('  ✓ HTML document validator correctly verifies structure, metadata, anchors, and script syntax');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 11: SQLite Database Persistence: validation_runs & validation_policies
    // -------------------------------------------------------------------------
    console.log('\n[Test 11] SQLite Persistence: validation_runs & validation_policies');
    {
      const taskId = 'TASK-PERSIST-TEST-' + Date.now();
      upsertTask({
        id: taskId,
        status: 'QUEUED',
        workspace: testDir,
        prompt: 'Test prompt'
      });

      // Insert validation run
      const run = insertValidationRun({
        taskId,
        strategy: 'html_document_validation',
        command: 'internal_html_validator',
        exitCode: 0,
        durationMs: 42,
        resultClassification: 'PASSED',
        passed: true,
        output: 'All checks passed',
        triggeredBy: 'orchestrator'
      });

      assert(run.id.startsWith('VRUN-'));
      const runs = getValidationRuns(taskId);
      assert.strictEqual(runs.length, 1);
      assert.strictEqual(runs[0].id, run.id);
      assert.strictEqual(runs[0].result_classification, 'PASSED');

      // Insert validation policy
      const policy = insertValidationPolicy({
        taskId,
        version: 1,
        originalCommand: 'npm test',
        effectiveStrategy: 'html_document_validation',
        provenance: 'GENERATED_AUTOMATICALLY',
        userAuthorized: true,
        changeRationale: 'Static HTML website has no package.json'
      });

      assert(policy.id.startsWith('VPOL-'));
      const policies = getValidationPolicies(taskId);
      assert.strictEqual(policies.length, 1);
      assert.strictEqual(policies[0].effective_strategy, 'html_document_validation');

      console.log('  ✓ SQLite tables validation_runs and validation_policies store and query correctly');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 12: SQLite Persistence: Single-Use Revalidation Confirmation Tokens
    // -------------------------------------------------------------------------
    console.log('\n[Test 12] SQLite Persistence: Single-Use Tokens');
    {
      const taskId = 'TASK-TOKEN-TEST-' + Date.now();
      const token = createRevalidationConfirmationToken(taskId, {
        targetStrategy: 'html_document_validation',
        targetFiles: ['index.html']
      }, 600);

      assert(token.startsWith('RVAL-'));

      // First verification: must succeed
      const firstCheck = verifyAndConsumeRevalidationToken(taskId, token);
      assert.strictEqual(firstCheck.valid, true);
      assert.strictEqual(firstCheck.payload.targetStrategy, 'html_document_validation');

      // Second verification: must fail (token already consumed)
      const secondCheck = verifyAndConsumeRevalidationToken(taskId, token);
      assert.strictEqual(secondCheck.valid, false);
      assert.strictEqual(secondCheck.reason, 'TOKEN_ALREADY_USED');

      console.log('  ✓ Single-use revalidation tokens prevent replay and double-execution');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 13: Revalidation Coordinator: Safe Preview with Single-Use Token
    // -------------------------------------------------------------------------
    console.log('\n[Test 13] Revalidation Coordinator: Safe Preview');
    {
      const taskId = 'TASK-REVAL-COORD-' + Date.now();
      const deliverablePath = path.join(testDir, 'index.html');
      fs.writeFileSync(deliverablePath, '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Test</title></head><body><h1>Hello</h1></body></html>', 'utf8');

      upsertTask({
        id: taskId,
        status: 'COMPLETED',
        workspace: testDir,
        prompt: 'Build landing page',
        contract: {
          projectProfile: 'web-static-html',
          targetFiles: ['index.html'],
          deliverableFiles: ['index.html'],
          userIntent: { deliverableType: 'STATIC_WEBSITE' }
        },
        testResults: {
          command: 'npm test',
          exitCode: 1,
          passed: false,
          status: 'TEST_ENVIRONMENT_ERROR'
        }
      });

      const preview = await coordinator.previewRevalidation(taskId);
      assert.strictEqual(preview.ok, true);
      assert.strictEqual(preview.canRevalidate, true);
      assert(preview.revalidationToken.startsWith('RVAL-'));
      assert(preview.fileHashes['index.html']);
      assert.strictEqual(preview.readOnlyGuarantees.invokesWorker, false);
      assert.strictEqual(preview.readOnlyGuarantees.invokesPlanner, false);

      console.log('  ✓ Revalidation preview generates valid token, checks deliverable existence, and enforces read-only guarantees');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 14: Revalidation Coordinator: Confirmation Execution & Zero Source Mod
    // -------------------------------------------------------------------------
    console.log('\n[Test 14] Revalidation Coordinator: Confirmation Execution');
    {
      const taskId = 'TASK-REVAL-EXEC-' + Date.now();
      const deliverablePath = path.join(testDir, 'index.html');
      const originalContent = fs.readFileSync(deliverablePath, 'utf8');

      upsertTask({
        id: taskId,
        status: 'COMPLETED',
        workspace: testDir,
        prompt: 'Build landing page',
        contract: {
          projectProfile: 'web-static-html',
          targetFiles: ['index.html'],
          deliverableFiles: ['index.html'],
          userIntent: { deliverableType: 'STATIC_WEBSITE' }
        },
        testResults: {
          command: 'npm test',
          exitCode: 1,
          passed: false,
          status: 'TEST_ENVIRONMENT_ERROR'
        }
      });

      // Preview to get token
      const preview = await coordinator.previewRevalidation(taskId);

      // Confirm revalidation
      const confirmRes = await coordinator.confirmRevalidation(taskId, preview.revalidationToken);
      assert.strictEqual(confirmRes.ok, true);
      assert.strictEqual(confirmRes.run.passed, true);
      assert.strictEqual(confirmRes.run.classification, 'PASSED');
      assert.strictEqual(confirmRes.assessment.status, 'CURRENTLY_VERIFIED');
      assert.strictEqual(confirmRes.assessment.isConsistent, true);

      // Verify that source code was NOT modified at all
      const afterContent = fs.readFileSync(deliverablePath, 'utf8');
      assert.strictEqual(afterContent, originalContent, 'Source file content must be exactly preserved');

      console.log('  ✓ Revalidation confirmed and executed without modifying project files, successfully updating assessment to CURRENTLY_VERIFIED');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 15: Revalidation Coordinator: Concurrency Lock Enforcement
    // -------------------------------------------------------------------------
    console.log('\n[Test 15] Revalidation Coordinator: Workspace Lock Enforcement');
    {
      const taskId = 'TASK-LOCK-TEST-' + Date.now();
      upsertTask({
        id: taskId,
        status: 'COMPLETED',
        workspace: testDir,
        prompt: 'Concurrency lock test',
        contract: { targetFiles: ['index.html'] }
      });

      const preview = await coordinator.previewRevalidation(taskId);

      // Acquire external lock on workspace
      defaultWorkspaceLockManager.acquireLock(testDir, 'OTHER-PROCESS-1', 'competing_mutation');

      try {
        await coordinator.confirmRevalidation(taskId, preview.revalidationToken);
        assert.fail('Should have failed due to workspace lock collision');
      } catch (err) {
        assert(err.message.includes('locked') || err.message.includes('WORKSPACE_LOCKED'));
        console.log('  ✓ Revalidation respects exclusive workspace locks and prevents concurrent collisions');
        passed++;
      } finally {
        defaultWorkspaceLockManager.releaseLock(testDir, 'OTHER-PROCESS-1');
      }
    }

    // -------------------------------------------------------------------------
    // TEST 16: Fastify API Endpoints
    // -------------------------------------------------------------------------
    console.log('\n[Test 16] Fastify API Endpoints');
    {
      const taskId = 'TASK-API-TEST-' + Date.now();
      upsertTask({
        id: taskId,
        status: 'COMPLETED',
        workspace: testDir,
        prompt: 'API test',
        testCmd: 'npm test',
        contract: {
          projectProfile: 'web-static-html',
          targetFiles: ['index.html'],
          deliverableFiles: ['index.html'],
          userIntent: { deliverableType: 'STATIC_WEBSITE' }
        },
        testResults: {
          command: 'npm test',
          exitCode: 1,
          passed: false,
          status: 'TEST_ENVIRONMENT_ERROR'
        }
      });

      // 1. GET /api/tasks/:id/verification-assessment
      const resAssess = await app.inject({
        method: 'GET',
        url: `/api/tasks/${taskId}/verification-assessment`,
        headers: authHeaders
      });
      assert.strictEqual(resAssess.statusCode, 200);
      const assessData = JSON.parse(resAssess.body);
      assert.strictEqual(assessData.isConsistent, false);
      assert.strictEqual(assessData.status, 'CURRENT_VERIFICATION_INCONSISTENT');

      // 2. GET /api/tasks/:id/validation-policy
      const resPolicy = await app.inject({
        method: 'GET',
        url: `/api/tasks/${taskId}/validation-policy`,
        headers: authHeaders
      });
      assert.strictEqual(resPolicy.statusCode, 200);
      const policyData = JSON.parse(resPolicy.body);
      assert.strictEqual(policyData.policy.isLegacyIncompatible, true);

      // 3. POST /api/tasks/:id/validation-policy/preview
      const resPrevPolicy = await app.inject({
        method: 'POST',
        url: `/api/tasks/${taskId}/validation-policy/preview`,
        headers: authHeaders,
        payload: { targetStrategy: 'html_document_validation' }
      });
      assert.strictEqual(resPrevPolicy.statusCode, 200);
      const prevData = JSON.parse(resPrevPolicy.body);
      assert.strictEqual(prevData.proposedPolicy.effectiveStrategy, 'html_document_validation');

      // 4. POST /api/tasks/:id/validation-policy/confirm
      const resConfPolicy = await app.inject({
        method: 'POST',
        url: `/api/tasks/${taskId}/validation-policy/confirm`,
        headers: authHeaders,
        payload: {
          targetStrategy: 'html_document_validation',
          rationale: 'Switch to static HTML document validation'
        }
      });
      assert.strictEqual(resConfPolicy.statusCode, 200);

      // 5. POST /api/tasks/:id/revalidate/preview
      const resPrevReval = await app.inject({
        method: 'POST',
        url: `/api/tasks/${taskId}/revalidate/preview`,
        headers: authHeaders,
        payload: {}
      });
      assert.strictEqual(resPrevReval.statusCode, 200);
      const revalPrevData = JSON.parse(resPrevReval.body);
      assert(revalPrevData.revalidationToken);

      // 6. POST /api/tasks/:id/revalidate/confirm
      const resConfReval = await app.inject({
        method: 'POST',
        url: `/api/tasks/${taskId}/revalidate/confirm`,
        headers: authHeaders,
        payload: { token: revalPrevData.revalidationToken }
      });
      assert.strictEqual(resConfReval.statusCode, 200);
      const revalConfData = JSON.parse(resConfReval.body);
      assert.strictEqual(revalConfData.run.passed, true);
      assert.strictEqual(revalConfData.assessment.isConsistent, true);

      // 7. GET /api/tasks/:id/validation-history
      const resHist = await app.inject({
        method: 'GET',
        url: `/api/tasks/${taskId}/validation-history`,
        headers: authHeaders
      });
      assert.strictEqual(resHist.statusCode, 200);
      const histData = JSON.parse(resHist.body);
      assert(histData.validationRuns.length >= 1);

      console.log('  ✓ All 7 Phase 10.11.3 Fastify API routes respond with accurate payload schemas');
      passed++;
    }

    // -------------------------------------------------------------------------
    // TEST 17: Target Task Forensic Validation: TASK-1792291284995-1rsc
    // -------------------------------------------------------------------------
    console.log('\n[Test 17] Target Task Forensic Validation (TASK-1792291284995-1rsc)');
    {
      const targetTaskId = 'TASK-1792291284995-1rsc';
      const historicalTarget = getTask(targetTaskId);

      if (historicalTarget) {
        // Assert historical task state is preserved non-destructively
        assert.strictEqual(historicalTarget.id, targetTaskId);
        assert.strictEqual(historicalTarget.status, 'COMPLETED', 'Historical status must remain COMPLETED');

        // Evaluate live assessment
        const assessment = evaluator.evaluateHistoricalTask(historicalTarget);
        assert.strictEqual(assessment.isConsistent, false, 'Historical task with failed test must be inconsistent');
        assert.strictEqual(assessment.status, VERIFICATION_ASSESSMENT.CURRENT_VERIFICATION_INCONSISTENT);
        assert.strictEqual(assessment.gateStatus, COMPLETION_GATE_STATUS.VALIDATION_ENVIRONMENT_ERROR);
        assert.strictEqual(assessment.actionRequired, 'REVALIDATION_REQUIRED');

        // Reconciled policy
        const policy = resolveEffectiveValidationPolicy(historicalTarget, historicalTarget.contract);
        assert.strictEqual(policy.isLegacyIncompatible, true);
        assert(policy.availableOptions.some(o => o.targetStrategy === 'html_document_validation'));

        // Preview revalidation against existing deliverables
        const preview = await coordinator.previewRevalidation(targetTaskId);
        assert.strictEqual(preview.ok, true);
        assert(preview.targetFiles.includes('aku-landing-page-perushaan/index.html') || preview.targetFiles.includes('index.html'));
        assert(preview.revalidationToken);

        console.log(`  ✓ Target task ${targetTaskId} truthfully recognized as CURRENT_VERIFICATION_INCONSISTENT and ready for safe revalidation`);
        passed++;
      } else {
        console.log(`  ℹ Target task ${targetTaskId} not present in test database, skipped.`);
      }
    }

  } catch (err) {
    console.error('\n❌ TEST RUNNER FAILED WITH EXCEPTION:', err);
    failed++;
  } finally {
    await app.close();
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {}
  }

  console.log('\n========================================================================');
  console.log(`  RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('========================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled fatal error in test runner:', err);
  process.exit(1);
});
