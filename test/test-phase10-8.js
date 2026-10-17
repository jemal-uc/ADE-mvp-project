/**
 * Test Suite: Phase 10.8 Capability-Based Agent Routing & API Endpoints
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const {
  WORKFLOW_TYPES,
  CapabilityRouter,
  defaultCapabilityRouter
} = require('../src/routing');

const { buildApp } = require('../src/server/app');
const { AgentRegistry } = require('../src/registry');
const { BaseAgentAdapter } = require('../src/adapters/base');
const { ALLOWED_SANDBOX_ROOT } = require('../src/config');

console.log('===============================================================');
console.log(' Phase 10.8 Capability-Based Agent Routing Test Suite');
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
  const testSandbox = path.join(ALLOWED_SANDBOX_ROOT, 'phase10-8-tests-' + Date.now());
  fs.mkdirSync(testSandbox, { recursive: true });

  let fastifyApp = null;

  try {
    // 1. Workflow Selection Matrix
    await runTest('1. Workflow Selection: routes profiles to matching specialized workflows', () => {
      const router = new CapabilityRouter();

      assert.strictEqual(router.selectWorkflow('web-spa-react'), WORKFLOW_TYPES.WEB_HEADLESS);
      assert.strictEqual(router.selectWorkflow('web-static-html'), WORKFLOW_TYPES.WEB_HEADLESS);
      assert.strictEqual(router.selectWorkflow('python-cli'), WORKFLOW_TYPES.PYTHON_VERIFICATION);
      assert.strictEqual(router.selectWorkflow('python-fastapi'), WORKFLOW_TYPES.PYTHON_VERIFICATION);
      assert.strictEqual(router.selectWorkflow('rust-cli'), WORKFLOW_TYPES.COMPILED_NATIVE);
      assert.strictEqual(router.selectWorkflow('desktop-tauri'), WORKFLOW_TYPES.COMPILED_NATIVE);
      assert.strictEqual(router.selectWorkflow('go-microservice'), WORKFLOW_TYPES.COMPILED_NATIVE);
      assert.strictEqual(router.selectWorkflow('mobile-android-kotlin'), WORKFLOW_TYPES.MOBILE_SDK);
      assert.strictEqual(router.selectWorkflow('mobile-flutter'), WORKFLOW_TYPES.MOBILE_SDK);
      assert.strictEqual(router.selectWorkflow('generic-polyglot'), WORKFLOW_TYPES.STANDARD);
    });

    // 2. scoreAgentForRole
    await runTest('2. scoreAgentForRole: evaluates capability alignment and role compatibility', () => {
      const router = new CapabilityRouter();

      class MockPlanner extends BaseAgentAdapter {
        constructor() {
          super({
            id: 'mock-p',
            name: 'Planner',
            supportedRoles: ['analyst'],
            capabilities: ['planning']
          });
        }
      }

      class MockCoder extends BaseAgentAdapter {
        constructor() {
          super({
            id: 'mock-c',
            name: 'Coder',
            supportedRoles: ['implementer'],
            capabilities: ['coding', 'file-editing', 'python-expert']
          });
        }
      }

      const planner = new MockPlanner();
      const coder = new MockCoder();

      const plannerAnalystScore = router.scoreAgentForRole(planner, 'analyst', 'generic-polyglot');
      assert.ok(plannerAnalystScore > 0, 'Planner must have positive score for analyst');

      const coderAnalystScore = router.scoreAgentForRole(coder, 'analyst', 'generic-polyglot');
      assert.strictEqual(coderAnalystScore, -1, 'Coder cannot be analyst if role unsupported');

      const coderPythonScore = router.scoreAgentForRole(coder, 'implementer', 'python-cli');
      const coderGenericScore = router.scoreAgentForRole(coder, 'implementer', 'generic-polyglot');
      assert.ok(coderPythonScore > coderGenericScore, 'Affinity bonus applied for python-cli');
    });

    // 3. Independence Enforcement in routeTask
    await runTest('3. Independence Enforcement: prevents same agent acting as analyst and implementer', () => {
      const customRegistry = new AgentRegistry();
      customRegistry.adapters.clear();

      class UniversalAgent extends BaseAgentAdapter {
        constructor(id, name) {
          super({
            id,
            name,
            supportedRoles: ['analyst', 'implementer', 'reviewer', 'orchestrator'],
            capabilities: ['planning', 'coding', 'diff-review']
          });
        }
      }

      const agentA = new UniversalAgent('agent-a', 'Agent A');
      const agentB = new UniversalAgent('agent-b', 'Agent B');
      customRegistry.register(agentA);
      customRegistry.register(agentB);

      const router = new CapabilityRouter(customRegistry);

      // Attempt assigning agent-a to both analyst and implementer
      const routed = router.routeTask({
        profileId: 'python-cli',
        requestedRoles: {
          analyst: 'agent-a',
          implementer: 'agent-a'
        }
      });

      assert.strictEqual(routed.roles.analyst, 'agent-a');
      assert.strictEqual(routed.roles.implementer, 'agent-b', 'Implementer must be diverted to alternate agent');
      assert.strictEqual(routed.routingDetails.independentReviewGate, true);
    });

    // Build Fastify App for API Route tests
    fastifyApp = await buildApp({ logger: false, port: 0 });

    // 4. API: GET /api/environment/capabilities
    await runTest('4. Fastify Route: GET /api/environment/capabilities returns Windows host toolchains', async () => {
      const res = await fastifyApp.inject({
        method: 'GET',
        url: '/api/environment/capabilities'
      });

      assert.strictEqual(res.statusCode, 200);
      const body = JSON.parse(res.payload);
      assert.strictEqual(body.success, true);
      assert.ok(body.data.toolchains.node);
      assert.strictEqual(body.data.os, 'win32');
    });

    // 5. API: GET /api/profiles
    await runTest('5. Fastify Route: GET /api/profiles returns 15 profiles', async () => {
      const res = await fastifyApp.inject({
        method: 'GET',
        url: '/api/profiles'
      });

      assert.strictEqual(res.statusCode, 200);
      const body = JSON.parse(res.payload);
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.total, 15);
      assert.strictEqual(body.data.length, 15);
    });

    // 6. API: GET /api/profiles/:id
    await runTest('6. Fastify Route: GET /api/profiles/:id returns targeted profile', async () => {
      const res = await fastifyApp.inject({
        method: 'GET',
        url: '/api/profiles/web-spa-react'
      });

      assert.strictEqual(res.statusCode, 200);
      const body = JSON.parse(res.payload);
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.data.id, 'web-spa-react');
      assert.strictEqual(body.data.platform, 'web');
    });

    // 7. API: POST /api/project-intelligence/detect
    await runTest('7. Fastify Route: POST /api/project-intelligence/detect analyzes workspace', async () => {
      const ws = path.join(testSandbox, 'api-detect-app');
      fs.mkdirSync(ws, { recursive: true });
      fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({
        name: 'api-detect',
        dependencies: { react: '^18.0.0' }
      }));

      const res = await fastifyApp.inject({
        method: 'POST',
        url: '/api/project-intelligence/detect',
        headers: {
          'x-requested-with': 'ade-orchestrator'
        },
        payload: { workspace: ws }
      });

      assert.strictEqual(res.statusCode, 200);
      const body = JSON.parse(res.payload);
      assert.strictEqual(body.success, true);
      assert.strictEqual(body.data.profileId, 'web-spa-react');
    });

  } finally {
    if (fastifyApp) {
      await fastifyApp.close();
    }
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
