/**
 * Test Suite: Phase 10.7 Cross-Platform Validation Adapters & Artifacts
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const {
  ValidationRouter,
  defaultValidationRouter,
  ArtifactManifest
} = require('../src/validation');

const { WebValidationAdapter } = require('../src/validation/web');
const { PythonValidationAdapter } = require('../src/validation/python');
const { AndroidValidationAdapter } = require('../src/validation/android');
const { FlutterValidationAdapter } = require('../src/validation/flutter');

const {
  VALIDATION_STATUSES,
  FAILURE_CATEGORIES
} = require('../src/evidence-manifest');

const { ALLOWED_SANDBOX_ROOT } = require('../src/config');

console.log('===============================================================');
console.log(' Phase 10.7 Cross-Platform Validation Adapters Test Suite');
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
  const testSandbox = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-7-tests-' + Date.now());
  fs.mkdirSync(testSandbox, { recursive: true });

  try {
    // 1. ValidationRouter: Adapter Resolution
    await runTest('1. ValidationRouter: matches adapters to profiles correctly', () => {
      const router = new ValidationRouter();

      const webAdapter = router.getAdapter('web-static-html');
      assert.ok(webAdapter instanceof WebValidationAdapter);

      const pyAdapter = router.getAdapter('python-cli');
      assert.ok(pyAdapter instanceof PythonValidationAdapter);

      const androidAdapter = router.getAdapter('mobile-android-kotlin');
      assert.ok(androidAdapter instanceof AndroidValidationAdapter);

      const flutterAdapter = router.getAdapter('mobile-flutter');
      assert.ok(flutterAdapter instanceof FlutterValidationAdapter);

      const unknown = router.getAdapter('non-existent-profile');
      assert.strictEqual(unknown, null);
    });

    // 2. WebValidationAdapter: Static HTML & JavaScript validation
    await runTest('2. WebValidationAdapter: static HTML validation catches syntax and missing scripts', () => {
      const adapter = new WebValidationAdapter();
      const ws = path.join(testSandbox, 'web-static');
      fs.mkdirSync(ws, { recursive: true });

      // Valid HTML
      const validHtml = path.join(ws, 'index.html');
      fs.writeFileSync(validHtml, '<!DOCTYPE html><html><head><script>const a = 10;</script></head><body><h1>Hello</h1></body></html>');
      const validRes = adapter.validateStaticHtml(validHtml, ws);
      assert.strictEqual(validRes.passed, true);
      assert.strictEqual(validRes.issues.length, 0);

      // Invalid HTML with script syntax error
      const brokenHtml = path.join(ws, 'broken.html');
      fs.writeFileSync(brokenHtml, '<!DOCTYPE html><html><body><script>const a = ;</script></body></html>');
      const brokenRes = adapter.validateStaticHtml(brokenHtml, ws);
      assert.strictEqual(brokenRes.passed, false);
      assert.ok(brokenRes.issues.some(i => i.includes('Syntax error')));

      // Missing external script
      const missingScriptHtml = path.join(ws, 'missing.html');
      fs.writeFileSync(missingScriptHtml, '<!DOCTYPE html><html><body><script src="non-existent.js"></script></body></html>');
      const missingRes = adapter.validateStaticHtml(missingScriptHtml, ws);
      assert.strictEqual(missingRes.passed, false);
      assert.ok(missingRes.issues.some(i => i.includes('does not exist')));
    });

    // 3. WebValidationAdapter: Microsoft Edge Headless Screenshot Capture
    await runTest('3. WebValidationAdapter: captures real headless browser PNG screenshot with Microsoft Edge', async () => {
      const adapter = new WebValidationAdapter();
      const ws = path.join(testSandbox, 'web-headless');
      fs.mkdirSync(ws, { recursive: true });

      const htmlPath = path.join(ws, 'index.html');
      fs.writeFileSync(htmlPath, `
        <!DOCTYPE html>
        <html>
        <head><title>Visual Smoke Test</title></head>
        <body style="background: #1e1e2e; color: #cdd6f4; font-family: sans-serif; padding: 40px;">
          <h1>ADE Orchestrator Headless Validation</h1>
          <p>Real Microsoft Edge visual rendering test</p>
        </body>
        </html>
      `);

      const screenshot = await adapter.captureHeadlessScreenshot(htmlPath);
      assert.ok(screenshot !== null, 'Screenshot capture must succeed with host Edge');
      assert.ok(fs.existsSync(screenshot.screenshotPath), 'Screenshot file must exist on disk');
      assert.ok(screenshot.sizeBytes > 1000, `Screenshot must be substantial (>1KB), was ${screenshot.sizeBytes}`);
    });

    // 4. PythonValidationAdapter: Syntax checking and verification
    await runTest('4. PythonValidationAdapter: validates python syntax and execution', async () => {
      const adapter = new PythonValidationAdapter();
      const ws = path.join(testSandbox, 'py-test');
      fs.mkdirSync(ws, { recursive: true });

      // Valid Python file
      const goodPy = path.join(ws, 'calc.py');
      fs.writeFileSync(goodPy, 'def add(a, b):\n    return a + b\n');

      const goodRecord = await adapter.validate(ws, {
        projectProfile: 'python-cli',
        targetFiles: ['calc.py']
      });
      assert.strictEqual(goodRecord.classification, VALIDATION_STATUSES.PASSED);
      assert.strictEqual(goodRecord.category, FAILURE_CATEGORIES.SUCCESS);

      // Broken Python file
      const badPy = path.join(ws, 'broken.py');
      fs.writeFileSync(badPy, 'def add(a, b\n    return a + b\n');

      const badRecord = await adapter.validate(ws, {
        projectProfile: 'python-cli',
        targetFiles: ['broken.py']
      });
      assert.strictEqual(badRecord.classification, VALIDATION_STATUSES.BUILD_FAILED);
      assert.strictEqual(badRecord.category, FAILURE_CATEGORIES.IMPLEMENTATION_DEFECT);
    });

    // 5. AndroidValidationAdapter: Toolchain Missing Guard
    await runTest('5. AndroidValidationAdapter: reports TOOLCHAIN_MISSING without host Android SDK', async () => {
      const adapter = new AndroidValidationAdapter();
      const ws = path.join(testSandbox, 'android-test');
      fs.mkdirSync(ws, { recursive: true });

      const record = await adapter.validate(ws, {
        projectProfile: 'mobile-android-kotlin',
        targetFiles: ['app/src/main/java/MainActivity.kt']
      });

      assert.strictEqual(record.classification, VALIDATION_STATUSES.TOOLCHAIN_MISSING);
      assert.strictEqual(record.category, FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE);
      assert.ok(record.suggestedRemediation.includes('Synthetic APK fabrication is strictly prohibited'));
    });

    // 6. FlutterValidationAdapter: Toolchain Missing Guard
    await runTest('6. FlutterValidationAdapter: reports TOOLCHAIN_MISSING without host Flutter SDK', async () => {
      const adapter = new FlutterValidationAdapter();
      const ws = path.join(testSandbox, 'flutter-test');
      fs.mkdirSync(ws, { recursive: true });

      const record = await adapter.validate(ws, {
        projectProfile: 'mobile-flutter',
        targetFiles: ['lib/main.dart']
      });

      assert.strictEqual(record.classification, VALIDATION_STATUSES.TOOLCHAIN_MISSING);
      assert.strictEqual(record.category, FAILURE_CATEGORIES.VALIDATION_INFRASTRUCTURE_ISSUE);
    });

    // 7. ArtifactManifest: Cryptographic SHA-256 verification of real deliverables
    await runTest('7. ArtifactManifest: registers real deliverable and computes SHA-256 hash', () => {
      const ws = path.join(testSandbox, 'artifact-test');
      fs.mkdirSync(ws, { recursive: true });

      const sampleFile = path.join(ws, 'calculator.py');
      fs.writeFileSync(sampleFile, 'def add(a, b): return a + b\n', 'utf8');

      const manifest = new ArtifactManifest({
        taskId: 'TASK-ART-1',
        projectProfile: 'python-cli'
      });

      const entry = manifest.addArtifact({
        filePath: sampleFile,
        artifactType: 'source_deliverable',
        isDeliverable: true
      });

      assert.strictEqual(entry.fileName, 'calculator.py');
      assert.strictEqual(entry.mimeType, 'text/x-python');
      assert.ok(entry.sha256.length === 64, 'SHA-256 must be 64-character hex');
      assert.strictEqual(entry.sizeBytes, fs.statSync(sampleFile).size);

      const json = manifest.toJSON();
      assert.strictEqual(json.artifacts.length, 1);
      assert.strictEqual(json.summary.totalArtifacts, 1);
      assert.strictEqual(json.artifacts[0].sha256, entry.sha256);
    });

    // 8. ArtifactManifest: Strictly refuses non-existent files (Anti-Hallucination Guard)
    await runTest('8. ArtifactManifest: rejects non-existent synthetic files with strict error', () => {
      const manifest = new ArtifactManifest({
        taskId: 'TASK-ART-2',
        projectProfile: 'mobile-android-kotlin'
      });

      assert.throws(() => {
        manifest.addArtifact({
          filePath: path.join(testSandbox, 'fake-app-release.apk'),
          artifactType: 'release_apk'
        });
      }, /Refusing to manifest non-existent artifact/);
    });

  } finally {
    try {
      fs.rmSync(testSandbox, { recursive: true, force: true });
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
