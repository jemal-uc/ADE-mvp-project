/**
 * Test Suite: Phase 10.6 Project Intelligence & Profile Registry
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const {
  PROJECT_PROFILES,
  getProfile,
  listProfiles,
  detectHostCapabilities,
  detectProjectIntelligence,
  TOOLCHAIN_STATUSES
} = require('../src/project-intelligence');

const {
  createContractFromPlan,
  computeContractHash
} = require('../src/contract');

const { ALLOWED_SANDBOX_ROOT } = require('../src/config');

console.log('===============================================================');
console.log(' Phase 10.6 Project Intelligence & Profile Registry Test Suite');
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
  const testSandbox = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-6-tests-' + Date.now());
  fs.mkdirSync(testSandbox, { recursive: true });

  try {
    // 1. Profile Registry: 15 profiles
    await runTest('1. Profile Registry: 16 specialized profiles registered', () => {
      const profilesList = listProfiles();
      assert.strictEqual(profilesList.length, 16);
      assert.strictEqual(Object.keys(PROJECT_PROFILES).length, 16);

      const expectedIds = [
        'web-spa-react', 'web-spa-vue', 'web-fullstack-nextjs', 'web-static-html',
        'python-cli', 'python-fastapi', 'fullstack-fastapi-react', 'desktop-tauri', 'desktop-electron',
        'mobile-android-kotlin', 'mobile-flutter', 'node-backend-fastify',
        'go-microservice', 'dotnet-core-api', 'rust-cli', 'generic-polyglot'
      ];
      for (const id of expectedIds) {
        const found = PROJECT_PROFILES[id];
        assert.ok(found, `Profile ${id} must exist in PROJECT_PROFILES`);
        assert.ok(found.platform, `Profile ${id} must have platform`);
        assert.ok(found.primaryLanguage, `Profile ${id} must have primaryLanguage`);
        assert.ok(Array.isArray(found.requiredToolchains), `Profile ${id} must have requiredToolchains`);
      }
    });

    // 2. getProfile lookup and fallback
    await runTest('2. getProfile: returns exact profile or fallback to generic-polyglot', () => {
      const reactProfile = getProfile('web-spa-react');
      assert.strictEqual(reactProfile.id, 'web-spa-react');
      assert.strictEqual(reactProfile.platform, 'web');

      const unknown = getProfile('non-existent-profile');
      assert.strictEqual(unknown.id, 'generic-polyglot');
    });

    // 3. detectHostCapabilities: detects host toolchains
    await runTest('3. detectHostCapabilities: probes Windows host toolchains', async () => {
      const caps = detectHostCapabilities(true);
      assert.ok(caps.detectedAt, 'Must include detectedAt');
      assert.strictEqual(caps.os, 'win32');
      assert.strictEqual(caps.toolchains.node.status, TOOLCHAIN_STATUSES.READY, 'Node must be READY');
      assert.strictEqual(caps.toolchains.git.status, TOOLCHAIN_STATUSES.READY, 'Git must be READY');
      assert.strictEqual(caps.toolchains.browser.status, TOOLCHAIN_STATUSES.READY, 'Edge browser must be READY');
      assert.ok(caps.summary.readyCount >= 3, 'At least Node, Git, Edge ready');
    });

    // 4. detectProjectIntelligence: Web SPA React Detection
    await runTest('4. detectProjectIntelligence: detects React SPA from package.json and vite.config.js', async () => {
      const ws = path.join(testSandbox, 'react-app');
      fs.mkdirSync(ws, { recursive: true });
      fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({
        name: 'test-react-app',
        dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0' },
        devDependencies: { vite: '^5.0.0' },
        scripts: { test: 'vitest run' }
      }, null, 2));
      fs.writeFileSync(path.join(ws, 'vite.config.js'), 'export default {}');

      const intel = detectProjectIntelligence(ws);
      assert.strictEqual(intel.profileId, 'web-spa-react');
      assert.strictEqual(intel.platform, 'web');
      assert.strictEqual(intel.framework, 'react');
      assert.strictEqual(intel.isMonorepo, false);
      assert.strictEqual(intel.suggestedTestCommand, 'npm test');
    });

    // 5. detectProjectIntelligence: Python FastAPI Detection
    await runTest('5. detectProjectIntelligence: detects Python FastAPI service', async () => {
      const ws = path.join(testSandbox, 'fastapi-app');
      fs.mkdirSync(ws, { recursive: true });
      fs.writeFileSync(path.join(ws, 'requirements.txt'), 'fastapi>=0.100.0\nuvicorn>=0.22.0\npytest>=7.0.0\n');
      fs.writeFileSync(path.join(ws, 'main.py'), 'from fastapi import FastAPI\napp = FastAPI()\n');

      const intel = detectProjectIntelligence(ws);
      assert.strictEqual(intel.profileId, 'python-fastapi');
      assert.strictEqual(intel.platform, 'backend');
      assert.strictEqual(intel.framework, 'fastapi');
      assert.strictEqual(intel.suggestedTestCommand, 'python -m unittest discover');
    });

    // 6. detectProjectIntelligence: Desktop Tauri Detection
    await runTest('6. detectProjectIntelligence: detects Tauri desktop application', async () => {
      const ws = path.join(testSandbox, 'tauri-app');
      const srcTauri = path.join(ws, 'src-tauri');
      fs.mkdirSync(srcTauri, { recursive: true });
      fs.writeFileSync(path.join(srcTauri, 'Cargo.toml'), '[package]\nname = "my-tauri-app"\n');
      fs.writeFileSync(path.join(srcTauri, 'tauri.conf.json'), '{"build": {}}');

      const intel = detectProjectIntelligence(ws);
      assert.strictEqual(intel.profileId, 'desktop-tauri');
      assert.strictEqual(intel.platform, 'desktop');
      assert.strictEqual(intel.framework, 'tauri');
    });

    // 7. detectProjectIntelligence: Monorepo Detection
    await runTest('7. detectProjectIntelligence: detects monorepo from pnpm-workspace.yaml', async () => {
      const ws = path.join(testSandbox, 'pnpm-monorepo');
      fs.mkdirSync(ws, { recursive: true });
      fs.writeFileSync(path.join(ws, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
      fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'root' }));

      const intel = detectProjectIntelligence(ws);
      assert.strictEqual(intel.isMonorepo, true);
      assert.strictEqual(intel.monorepoType, 'pnpm');
    });

    // 8. Task Contract enrichment: includes project profile & toolchain compatibility
    await runTest('8. Task Contract: embeds projectProfile and platformConstraints into contract', () => {
      const dummyPlan = {
        taskId: 'TASK-INTEL-1',
        taskDescription: 'Create Python CLI',
        targetFile: 'cli.py',
        acceptanceCriteria: ['Supports --help'],
        implementationInstructions: 'Write cli.py'
      };

      const options = {
        projectProfile: 'python-cli',
        platformConstraints: { platform: 'cli' }
      };

      const contract = createContractFromPlan(dummyPlan, 'Create Python CLI', testSandbox, options);
      assert.strictEqual(contract.projectProfile, 'python-cli');
      assert.strictEqual(contract.platformConstraints.platform, 'cli');
      assert.ok(contract.contractHash, 'Contract must have deterministic hash');
    });

    // 9. Contract Hash Determinism with Profile Data
    await runTest('9. Contract Hash Determinism: identical inputs generate identical hash', () => {
      const dummyPlan = {
        taskId: 'TASK-INTEL-2',
        taskDescription: 'Build React Component',
        targetFile: 'src/App.tsx',
        acceptanceCriteria: ['Renders button'],
        implementationInstructions: 'Write App.tsx'
      };

      const options = {
        projectProfile: 'web-spa-react',
        platformConstraints: { platform: 'web' }
      };

      const contractA = createContractFromPlan(dummyPlan, 'Build React Component', testSandbox, options);
      const contractB = createContractFromPlan(dummyPlan, 'Build React Component', testSandbox, options);

      assert.strictEqual(contractA.contractHash, contractB.contractHash);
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
