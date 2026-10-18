/**
 * Phase 10.11.1 Acceptance & Regression Test Suite
 * Tests Permanent Provider Runtime Discovery, Configurable CLI Paths,
 * Accurate Error Classification, Preflight Task Recovery,
 * Static HTML Intent Detection & Document Validation.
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
  upsertTask
} = require('../src/db');
const {
  ProviderExecutableResolver,
  defaultProviderResolver,
  PROVIDER_FAILURE_CODES,
  RESOLUTION_SOURCES
} = require('../src/provider-resolver');
const { checkCodexPreflight } = require('../src/codex-preflight');
const {
  evaluatePreflightRecoveryEligibility,
  previewPreflightRecovery,
  confirmPreflightRecovery
} = require('../src/recovery-coordinator');
const { classifyIntent, DELIVERABLE_TYPES } = require('../src/intent');
const { detectProjectType } = require('../src/project-intelligence/detector');
const { executeHtmlValidation, runValidation } = require('../src/testing');

async function runTests() {
  console.log('===============================================================');
  console.log('  PHASE 10.11.1: PROVIDER RUNTIME DISCOVERY ACCEPTANCE SUITE   ');
  console.log('===============================================================');

  let passed = 0;
  let failed = 0;

  const app = await buildApp({ port: 3099, logger: false });
  const sessionToken = getOrCreateSessionToken();
  const authHeaders = {
    host: '127.0.0.1:3099',
    'x-session-token': sessionToken,
    'x-requested-with': 'XMLHttpRequest',
    'content-type': 'application/json'
  };

  const testCases = [
    // -------------------------------------------------------------------------
    // TEST 1: Discovered Active Codex Executable & Version Probing
    // -------------------------------------------------------------------------
    {
      name: '1. Discover active Codex executable with version probe and healthy status',
      fn: async () => {
        const resolver = new ProviderExecutableResolver();
        const health = await resolver.checkHealth('codex');

        assert.strictEqual(health.providerId, 'codex', 'Provider ID should be codex');
        assert.strictEqual(health.status, 'HEALTHY', `Codex status should be HEALTHY, got: ${health.status} (${health.failureCode}: ${health.lastFailure})`);
        assert(health.executablePath, 'Should have resolved an executable path');
        assert(fs.existsSync(health.executablePath), `Resolved executable must exist on disk: ${health.executablePath}`);
        assert(health.version, 'Should have resolved a version string');
        assert(health.version.toLowerCase().includes('codex'), `Version should contain 'codex', got: ${health.version}`);
        assert(
          [RESOLUTION_SOURCES.KNOWN_INSTALLATION, RESOLUTION_SOURCES.SYSTEM_PATH, RESOLUTION_SOURCES.CONFIGURED_PATH].includes(health.source),
          `Source should be known installation, system path, or configured path, got: ${health.source}`
        );
      }
    },

    // -------------------------------------------------------------------------
    // TEST 2: Discovered Active Antigravity Executable & Version Probing
    // -------------------------------------------------------------------------
    {
      name: '2. Discover active Antigravity executable with version probe and healthy status',
      fn: async () => {
        const resolver = new ProviderExecutableResolver();
        const health = await resolver.checkHealth('antigravity');

        assert.strictEqual(health.providerId, 'antigravity', 'Provider ID should be antigravity');
        assert.strictEqual(health.status, 'HEALTHY', `Antigravity status should be HEALTHY, got: ${health.status} (${health.failureCode}: ${health.lastFailure})`);
        assert(health.executablePath, 'Should have resolved an executable path');
        assert(fs.existsSync(health.executablePath), `Resolved executable must exist on disk: ${health.executablePath}`);
        assert(health.version, 'Should have resolved a version string');
        assert(
          [RESOLUTION_SOURCES.SYSTEM_PATH, RESOLUTION_SOURCES.KNOWN_INSTALLATION, RESOLUTION_SOURCES.CONFIGURED_PATH].includes(health.source),
          `Source should be system path or known installation, got: ${health.source}`
        );
      }
    },

    // -------------------------------------------------------------------------
    // TEST 3: Stale Configured Path Fallback & Audit Logging
    // -------------------------------------------------------------------------
    {
      name: '3. Stale configured path gracefully falls back to auto-discovered candidate',
      fn: async () => {
        const resolver = new ProviderExecutableResolver();
        const staleFakePath = 'C:\\NonExistent\\OpenAI\\Codex\\bin\\obsolete_hash\\codex.exe';

        // Set stale path with autoDiscover enabled
        resolver.setConfiguredPath('codex', staleFakePath, true);

        const resolution = await resolver.resolve('codex');
        assert.strictEqual(resolution.ok, true, 'Should succeed via fallback candidate');
        const activePath = resolution.executablePath || resolution.canonicalPath;
        assert.notStrictEqual(activePath, staleFakePath, 'Should not return the stale non-existent path');
        assert(fs.existsSync(activePath), 'Fallback path must exist');
        assert.strictEqual(resolution.source, RESOLUTION_SOURCES.AUTO_DISCOVERED_FALLBACK, 'Source should be AUTO_DISCOVERED_FALLBACK');

        // Reset resolver configuration (which records audit event)
        await resolver.resetProvider('codex');

        // Verify audit log has recorded the event
        const auditLog = resolver.getAuditLog();
        assert(auditLog.length > 0, 'Audit log should record provider configuration change');
        const latestCodexAudit = auditLog.find((e) => e.providerId === 'codex');
        assert(latestCodexAudit, 'Should find audit record for codex');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 4: Accurate Error Classification (Missing File is NOT Auth Failure)
    // -------------------------------------------------------------------------
    {
      name: '4. Accurate error classifications decouple missing executable from auth failure',
      fn: async () => {
        const resolver = new ProviderExecutableResolver();

        // 1. Missing executable test
        const nonExistentPath = 'C:\\NonExistentPath\\DefinitelyDoesNotExist\\cli.exe';
        const missingResult = await resolver.testCandidate('codex', nonExistentPath);
        assert.strictEqual(missingResult.ok, false, 'Candidate test must fail');
        assert.strictEqual(
          missingResult.failureCode,
          PROVIDER_FAILURE_CODES.PROVIDER_EXECUTABLE_NOT_FOUND,
          'Must classify missing file as PROVIDER_EXECUTABLE_NOT_FOUND'
        );
        assert.notStrictEqual(
          missingResult.failureCode,
          'PROVIDER_AUTH_FAILURE',
          'Must NEVER classify missing executable as auth failure'
        );

        // 2. Invalid non-executable file test
        const tempInvalidFile = path.join(ALLOWED_SANDBOX_ROOT, `invalid-bin-${Date.now()}.txt`);
        fs.writeFileSync(tempInvalidFile, 'plain text script', 'utf8');

        try {
          const invalidResult = await resolver.testCandidate('codex', tempInvalidFile);
          assert.strictEqual(invalidResult.ok, false, 'Non-binary file must fail execution');
          assert(
            [PROVIDER_FAILURE_CODES.PROVIDER_EXECUTABLE_INVALID, PROVIDER_FAILURE_CODES.PROVIDER_RUNTIME_UNAVAILABLE].includes(invalidResult.failureCode),
            `Must classify as INVALID or UNAVAILABLE, got: ${invalidResult.failureCode}`
          );
        } finally {
          if (fs.existsSync(tempInvalidFile)) fs.unlinkSync(tempInvalidFile);
        }

        // 3. Codex Preflight check with invalid path classification
        const preflight = await checkCodexPreflight(ALLOWED_SANDBOX_ROOT, { executable: nonExistentPath });
        assert.strictEqual(preflight.ok, false, 'Preflight must fail for non-existent path');
        assert.strictEqual(
          preflight.failureCode,
          PROVIDER_FAILURE_CODES.PROVIDER_EXECUTABLE_NOT_FOUND,
          'Preflight failure code must be PROVIDER_EXECUTABLE_NOT_FOUND'
        );
        assert.strictEqual(
          preflight.auth.status,
          'UNKNOWN',
          'Auth status should remain UNKNOWN when executable is missing'
        );
      }
    },

    // -------------------------------------------------------------------------
    // TEST 5: Engine Preflight Rejection Blocking Execution
    // -------------------------------------------------------------------------
    {
      name: '5. Engine Provider Preflight check blocks execution early on unavailable provider',
      fn: async () => {
        const { runProviderPreflight, ProviderPreflightError } = require('../src/engine');

        // Test passing check with active providers
        const activeResolver = new ProviderExecutableResolver();
        const activeCheck = await runProviderPreflight(['codex', 'antigravity'], activeResolver);
        assert.strictEqual(activeCheck.ok, true, 'Active providers should pass preflight');

        // Test failing check with custom resolver missing codex
        const brokenResolver = new ProviderExecutableResolver();
        brokenResolver.setConfiguredPath('codex', 'C:\\Broken\\Path\\codex.exe', false);

        let thrownError = null;
        try {
          await runProviderPreflight(['codex'], brokenResolver);
        } catch (err) {
          thrownError = err;
        } finally {
          await brokenResolver.resetProvider('codex');
        }

        assert(thrownError, 'Preflight must throw when a provider is unavailable');
        assert(thrownError instanceof ProviderPreflightError, 'Must be instance of ProviderPreflightError');
        assert.strictEqual(thrownError.providerId, 'codex', 'Must name the failing provider');
        assert.strictEqual(thrownError.code, PROVIDER_FAILURE_CODES.PROVIDER_EXECUTABLE_NOT_FOUND, 'Must have accurate failure code');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 6: Historical Task TASK-1792283377867-p33i Recovery Preview
    // -------------------------------------------------------------------------
    {
      name: '6. Historical task TASK-1792283377867-p33i generates recovery preview with status preserved',
      fn: async () => {
        const targetTaskId = 'TASK-1792283377867-p33i';
        const task = getTask(targetTaskId);
        assert(task, `Historical task ${targetTaskId} must exist in SQLite database`);
        assert.strictEqual(task.status, 'FAILED', 'Historical task status must be FAILED');

        // Evaluate eligibility
        const eligibility = await evaluatePreflightRecoveryEligibility(task);
        assert.strictEqual(eligibility.eligible, true, `Task should be eligible for recovery: ${eligibility.reason}`);

        // Generate Preview
        const previewResult = await previewPreflightRecovery(targetTaskId);
        assert.strictEqual(previewResult.ok, true, 'Preview should succeed');
        assert.strictEqual(previewResult.eligible, true, 'Preview should confirm eligibility');
        assert(previewResult.token, 'Must generate single-use recovery token');
        assert(previewResult.token.startsWith('RTOK-'), `Token must start with RTOK-, got: ${previewResult.token}`);
        assert(previewResult.preview, 'Must include preview details');
        assert.strictEqual(previewResult.preview.deliverableType, DELIVERABLE_TYPES.STATIC_WEBSITE, 'Must classify as STATIC_WEBSITE');
        assert.strictEqual(previewResult.preview.providers.codex.status, 'HEALTHY', 'Codex provider must be HEALTHY');

        // Crucial invariant: historical task record must NOT be mutated by preview
        const unchangedTask = getTask(targetTaskId);
        assert.strictEqual(unchangedTask.status, 'FAILED', 'Historical task status must remain FAILED after preview');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 7: Preflight Recovery Confirmation & Single-Use Token Invalidation
    // -------------------------------------------------------------------------
    {
      name: '7. Preflight recovery confirmation consumes token and re-queues execution cleanly',
      fn: async () => {
        const testWorkspace = path.join(ALLOWED_SANDBOX_ROOT, `test-preflight-rec-${Date.now()}`);
        fs.mkdirSync(testWorkspace, { recursive: true });

        const syntheticTaskId = `TASK-PREFLIGHT-TEST-${Date.now()}`;
        upsertTask({
          id: syntheticTaskId,
          prompt: 'buatkan landing page static html baru',
          workspace: testWorkspace,
          status: 'FAILED',
          plan: null,
          gitDiff: null,
          testResults: null,
          review: null,
          error: {
            code: 'PROVIDER_EXECUTABLE_NOT_FOUND',
            message: 'Executable not found at obsolete path'
          },
          durationMs: 42,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });

        // 1. Generate preview & token
        const preview = await previewPreflightRecovery(syntheticTaskId);
        assert.strictEqual(preview.ok, true, 'Preview must succeed');
        assert(preview.token, 'Token must be present');

        // 2. Confirm recovery with token
        const confirmResult = await confirmPreflightRecovery(syntheticTaskId, preview.token);
        assert.strictEqual(confirmResult.success, true, 'Confirmation must succeed');
        assert.strictEqual(confirmResult.taskId, syntheticTaskId);
        assert.strictEqual(confirmResult.status, 'QUEUED', 'Task must transition to QUEUED for clean re-execution');

        // 3. Verify task state in SQLite
        const reQueuedTask = getTask(syntheticTaskId);
        assert.strictEqual(reQueuedTask.status, 'QUEUED');
        assert.strictEqual(reQueuedTask.error, null, 'Error should be reset for new execution attempt');

        // 4. Invariant: Replay of the same token must fail
        let replayError = null;
        try {
          await confirmPreflightRecovery(syntheticTaskId, preview.token);
        } catch (err) {
          replayError = err;
        }
        assert(replayError, 'Replay of consumed confirmation token must throw error');
        assert.strictEqual(replayError.code, 'INVALID_RECOVERY_TOKEN', 'Must fail with INVALID_RECOVERY_TOKEN');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 8: Static HTML Intent Classification & Typo Tolerance
    // -------------------------------------------------------------------------
    {
      name: '8. Static HTML intent classification handles typo and classifies zero backend requirements',
      fn: async () => {
        const promptWithTypo = 'buatkan aku standlone html baru landing page perusahaan';
        const intent = classifyIntent(promptWithTypo);

        assert.strictEqual(intent.deliverableType, DELIVERABLE_TYPES.STATIC_WEBSITE, 'Must classify as STATIC_WEBSITE');
        assert.strictEqual(intent.targetPlatform, 'web', 'Platform must be web');
        assert.strictEqual(intent.primaryLanguage, 'html', 'Primary language must be html');
        assert.strictEqual(intent.requiresDatabase, false, 'Must not require database');
        assert.strictEqual(intent.requiresBackend, false, 'Must not require backend');
        assert.strictEqual(intent.requiresAuth, false, 'Must not require authentication');
        assert.strictEqual(intent.hasExternalFiles, false, 'Should detect no external files in workspace');

        // Test Project Intelligence Detector on HTML intent
        const intelligence = detectProjectType(ALLOWED_SANDBOX_ROOT, intent);
        assert.strictEqual(intelligence.projectType, 'web-static-html', 'Project type must be web-static-html');
        assert(intelligence.primaryLanguage.includes('html'), `Language must include html, got: ${intelligence.primaryLanguage}`);
        assert.strictEqual(intelligence.suggestedTestCommand, null, 'Must NOT suggest npm test for static HTML');
      }
    },

    // -------------------------------------------------------------------------
    // TEST 9: Static HTML Validation & Actionable Non-Node Test Guard
    // -------------------------------------------------------------------------
    {
      name: '9. Static HTML validation verifies DOM structure & guards against invalid npm test command',
      fn: async () => {
        const htmlDir = path.join(ALLOWED_SANDBOX_ROOT, `test-html-val-${Date.now()}`);
        fs.mkdirSync(htmlDir, { recursive: true });

        try {
          // Create valid HTML file with responsive meta
          const validHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Company Landing Page</title>
  <style>body { font-family: sans-serif; }</style>
</head>
<body>
  <h1>Welcome to Our Company</h1>
  <script>console.log("Ready");</script>
</body>
</html>`;
          fs.writeFileSync(path.join(htmlDir, 'index.html'), validHtml, 'utf8');

          const validationResult = await executeHtmlValidation(htmlDir);
          assert.strictEqual(validationResult.passed, true, `HTML validation should pass, got: ${JSON.stringify(validationResult)}`);
          assert.strictEqual(validationResult.totalChecks, 4, 'Should execute 4 HTML validation checks');

          // Guard against running npm test when no package.json exists
          const testTask = {
            id: 'TASK-TEST-HTML-GUARD',
            workspace: htmlDir,
            userIntent: { deliverableType: DELIVERABLE_TYPES.STATIC_WEBSITE }
          };
          const guardResult = await runValidation(testTask, 'npm test');
          assert.strictEqual(guardResult.passed, false, 'Running npm test without package.json must not pass');
          assert.strictEqual(guardResult.error, 'TEST_ENVIRONMENT_ERROR', 'Must return TEST_ENVIRONMENT_ERROR');
          assert(
            guardResult.output.includes('package.json not found'),
            'Output must provide actionable message explaining missing package.json'
          );
        } finally {
          // Cleanup
          try {
            fs.rmSync(htmlDir, { recursive: true, force: true });
          } catch {}
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST 10: Provider Settings & Runtimes HTTP API Endpoints
    // -------------------------------------------------------------------------
    {
      name: '10. Provider HTTP endpoints support listing, candidate detection, path configuration and reset',
      fn: async () => {
        // 1. GET /api/providers/runtimes
        const getRes = await app.inject({
          method: 'GET',
          url: '/api/providers/runtimes',
          headers: authHeaders
        });
        assert.strictEqual(getRes.statusCode, 200, 'GET /api/providers/runtimes must return 200');
        const getData = JSON.parse(getRes.payload);
        assert.strictEqual(getData.success, true);
        assert(Array.isArray(getData.runtimes), 'Runtimes must be an array');
        assert(getData.runtimes.some((r) => r.providerId === 'codex'), 'Must include codex runtime');
        assert(getData.runtimes.some((r) => r.providerId === 'antigravity'), 'Must include antigravity runtime');

        // 2. POST /api/providers/runtimes/codex/detect
        const detectRes = await app.inject({
          method: 'POST',
          url: '/api/providers/runtimes/codex/detect',
          headers: authHeaders,
          payload: {}
        });
        assert.strictEqual(detectRes.statusCode, 200, 'Candidate detection must return 200');
        const detectData = JSON.parse(detectRes.payload);
        assert.strictEqual(detectData.success, true);
        assert(detectData.candidates.length > 0, 'Must discover at least 1 candidate for Codex');

        // 3. POST /api/providers/runtimes/codex/test with candidate path
        const candidate = detectData.candidates[0];
        const testRes = await app.inject({
          method: 'POST',
          url: '/api/providers/runtimes/codex/test',
          headers: authHeaders,
          payload: { path: candidate.path }
        });
        assert.strictEqual(testRes.statusCode, 200, 'Test candidate must return 200');
        const testData = JSON.parse(testRes.payload);
        assert.strictEqual(testData.result.ok, true, 'Testing detected candidate must succeed');

        // 4. POST /api/providers/runtimes/codex/configure
        const configRes = await app.inject({
          method: 'POST',
          url: '/api/providers/runtimes/codex/configure',
          headers: authHeaders,
          payload: { path: candidate.path, autoDiscover: true }
        });
        assert.strictEqual(configRes.statusCode, 200, 'Configure must return 200');
        const configData = JSON.parse(configRes.payload);
        assert.strictEqual(configData.success, true);
        assert.strictEqual(configData.health.status, 'HEALTHY');

        // 5. POST /api/providers/runtimes/codex/reset
        const resetRes = await app.inject({
          method: 'POST',
          url: '/api/providers/runtimes/codex/reset',
          headers: authHeaders,
          payload: {}
        });
        assert.strictEqual(resetRes.statusCode, 200, 'Reset must return 200');
        const resetData = JSON.parse(resetRes.payload);
        assert.strictEqual(resetData.success, true);
        assert.strictEqual(resetData.health.autoDiscover, true);

        // 6. GET /api/providers/runtimes/audit-log
        const auditRes = await app.inject({
          method: 'GET',
          url: '/api/providers/runtimes/audit-log',
          headers: authHeaders
        });
        assert.strictEqual(auditRes.statusCode, 200, 'Audit log endpoint must return 200');
        const auditData = JSON.parse(auditRes.payload);
        assert.strictEqual(auditData.success, true);
        assert(Array.isArray(auditData.history), 'Audit history must be an array');
      }
    }
  ];

  for (const tc of testCases) {
    try {
      await tc.fn();
      console.log(`  ✓ PASS: ${tc.name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ FAIL: ${tc.name}`);
      console.error(`    ${err.stack || err.message}`);
      failed++;
    }
  }

  console.log('---------------------------------------------------------------');
  console.log(`TOTAL: ${testCases.length} | PASSED: ${passed} | FAILED: ${failed}`);
  console.log('===============================================================');

  await app.close();

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal error during test run:', err);
  process.exit(1);
});
