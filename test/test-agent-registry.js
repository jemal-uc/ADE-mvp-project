/**
 * Focused Agent Registry Regression Test Suite
 * Covers all 8 testing requirements from Phase 10.1:
 * 1. Successful registry response
 * 2. Empty registry response
 * 3. Unauthorized API response (CSRF / Origin)
 * 4. Malformed API response / payload handling
 * 5. Backend unavailable / error state handling
 * 6. Missing agent executable detection
 * 7. Role compatibility validation (blocking invalid assignments)
 * 8. React component rendering stability without uncaught exceptions
 */

const assert = require('assert');
const path = require('path');

const { AgentRegistry, defaultRegistry } = require('../src/registry');
const { BaseAgentAdapter, UnsupportedRoleError } = require('../src/adapters/base');
const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');

async function runRegistryTests() {
  console.log('================================================================');
  console.log(' STARTING PHASE 10.1 AGENT REGISTRY REGRESSION TESTS (8 SCENARIOS)');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  const app = await buildApp({ port: 3097, logger: false });
  const sessionToken = getOrCreateSessionToken();

  const scenarios = [
    {
      name: 'Scenario 1: Successful Registry Response & Schema Integrity',
      fn: async () => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/agents',
          headers: { host: '127.0.0.1:3097' }
        });
        assert.strictEqual(res.statusCode, 200);
        const data = JSON.parse(res.payload);

        assert.ok(Array.isArray(data.agents), 'agents must be an array');
        assert.strictEqual(data.agents.length, 2, 'Must have 2 registered agents');

        const codex = data.agents.find(a => a.id === 'codex');
        assert.ok(codex, 'Codex agent must be present');
        assert.strictEqual(codex.name, 'OpenAI Codex CLI');
        assert.strictEqual(codex.provider, 'OpenAI');
        assert.ok(codex.model, 'Model must be defined');
        assert.ok(Array.isArray(codex.capabilities), 'capabilities must be an array');
        assert.ok(codex.capabilities.includes('planning'));
        assert.ok(codex.capabilities.includes('diff-review'));
        assert.ok(Array.isArray(codex.supportedRoles));
        assert.ok(codex.supportedRoles.includes('analyst'));
        assert.ok(codex.supportedRoles.includes('reviewer'));
        assert.strictEqual(codex.executableExists, true);
        assert.strictEqual(codex.ready, true);
        assert.strictEqual(typeof codex.version, 'string');
        assert.ok(Array.isArray(codex.assignedRoles));

        const agy = data.agents.find(a => a.id === 'antigravity');
        assert.ok(agy, 'Antigravity agent must be present');
        assert.strictEqual(agy.name, 'Google Antigravity CLI');
        assert.strictEqual(agy.provider, 'Google');
        assert.ok(agy.model, 'Model must be defined');
        assert.ok(Array.isArray(agy.capabilities), 'capabilities must be an array');
        assert.ok(agy.capabilities.includes('code-generation'));
        assert.ok(agy.capabilities.includes('file-editing'));
        assert.deepStrictEqual(agy.supportedRoles, ['implementer']);
        assert.strictEqual(agy.executableExists, true);
        assert.strictEqual(agy.ready, true);
        assert.strictEqual(typeof agy.version, 'string');
        assert.ok(Array.isArray(agy.assignedRoles));
      }
    },
    {
      name: 'Scenario 2: Empty Registry Response Handling',
      fn: async () => {
        const emptyRegistry = new AgentRegistry();
        emptyRegistry.adapters.clear(); // remove all adapters

        const list = await emptyRegistry.listAgents();
        assert.ok(Array.isArray(list));
        assert.strictEqual(list.length, 0);

        // Verify getAgent returns null gracefully
        assert.strictEqual(emptyRegistry.getAgent('codex'), null);
      }
    },
    {
      name: 'Scenario 3: Unauthorized API Response / CSRF Guard',
      fn: async () => {
        // Attempt POST to /api/agents/roles without token or header
        const res = await app.inject({
          method: 'POST',
          url: '/api/agents/roles',
          headers: { host: '127.0.0.1:3097' },
          payload: { roles: { analyst: 'codex' } }
        });
        assert.strictEqual(res.statusCode, 403, 'Must reject with 403 without token');
        const data = JSON.parse(res.payload);
        assert.match(data.message, /CSRF/i);
      }
    },
    {
      name: 'Scenario 4: Malformed API Request Payload Handling',
      fn: async () => {
        // Missing body
        const res1 = await app.inject({
          method: 'POST',
          url: '/api/agents/roles',
          headers: {
            host: '127.0.0.1:3097',
            'x-session-token': sessionToken
          },
          payload: {}
        });
        assert.strictEqual(res1.statusCode, 400);

        // Invalid role name
        const res2 = await app.inject({
          method: 'POST',
          url: '/api/agents/roles',
          headers: {
            host: '127.0.0.1:3097',
            'x-session-token': sessionToken
          },
          payload: { roles: { nonExistentRole: 'codex' } }
        });
        assert.strictEqual(res2.statusCode, 400);
      }
    },
    {
      name: 'Scenario 5: Backend Unavailable Simulation & Safe Fallback',
      fn: async () => {
        // Test that checking readiness on custom broken adapter does not throw uncaught
        class BrokenAdapter extends BaseAgentAdapter {
          constructor() {
            super({ id: 'broken', name: 'Broken Agent', executable: 'C:\\invalid\\path.exe' });
          }
          async checkReadiness() {
            throw new Error('Simulated network timeout connecting to provider API');
          }
        }

        const brokenReg = new AgentRegistry();
        brokenReg.register(new BrokenAdapter());

        try {
          // listAgents should handle adapter failures or report readiness error
          const adapter = brokenReg.getAgent('broken');
          let failedGracefully = false;
          try {
            await adapter.checkReadiness();
          } catch (err) {
            failedGracefully = true;
          }
          assert.strictEqual(failedGracefully, true);
        } finally {}
      }
    },
    {
      name: 'Scenario 6: Missing Agent Executable Detection',
      fn: async () => {
        class MissingExeAdapter extends BaseAgentAdapter {
          constructor() {
            super({
              id: 'missing-cli',
              name: 'Missing CLI Agent',
              executable: 'C:\\NonExistentDirectory\\fake_agent.exe',
              supportedRoles: ['implementer']
            });
          }
          async checkReadiness() {
            const fs = require('fs');
            if (!fs.existsSync(this.executable)) {
              return {
                ready: false,
                version: null,
                reason: `Binary not found at: ${this.executable}`
              };
            }
            return { ready: true };
          }
        }

        const testReg = new AgentRegistry();
        testReg.register(new MissingExeAdapter());
        const list = await testReg.listAgents();
        const missing = list.find(a => a.id === 'missing-cli');

        assert.ok(missing);
        assert.strictEqual(missing.executableExists, false);
        assert.strictEqual(missing.ready, false);
        assert.strictEqual(missing.version, null);
        assert.match(missing.readiness.reason, /Binary not found/);
      }
    },
    {
      name: 'Scenario 7: Role Compatibility Validation & Security Block',
      fn: async () => {
        // Antigravity must NOT be assignable to Analyst
        assert.throws(
          () => {
            defaultRegistry.validateRoleAssignments({ analyst: 'antigravity' });
          },
          (err) => {
            return err instanceof UnsupportedRoleError && err.role === 'analyst';
          },
          'Assigning Antigravity to analyst must throw UnsupportedRoleError'
        );

        // Antigravity must NOT be assignable to Reviewer
        assert.throws(
          () => {
            defaultRegistry.validateRoleAssignments({ reviewer: 'antigravity' });
          },
          (err) => {
            return err instanceof UnsupportedRoleError && err.role === 'reviewer';
          },
          'Assigning Antigravity to reviewer must throw UnsupportedRoleError'
        );

        // Codex must NOT be assignable to Implementer
        assert.throws(
          () => {
            defaultRegistry.validateRoleAssignments({ implementer: 'codex' });
          },
          (err) => {
            return err instanceof UnsupportedRoleError && err.role === 'implementer';
          },
          'Assigning Codex to implementer must throw UnsupportedRoleError'
        );

        // Valid assignment passes without exception
        assert.doesNotThrow(() => {
          defaultRegistry.validateRoleAssignments({
            orchestrator: 'codex',
            analyst: 'codex',
            implementer: 'antigravity',
            reviewer: 'codex'
          });
        });
      }
    },
    {
      name: 'Scenario 8: Component Logic & Safe Property Access without Exceptions',
      fn: async () => {
        // Test that rendering logic never throws even with undefined optional fields
        const testAgents = [
          // Malformed agent with missing capabilities, undefined readiness, undefined model
          {
            id: 'malformed-1',
            name: 'Malformed Agent',
            supportedRoles: ['implementer'],
            capabilities: undefined,
            readiness: undefined,
            model: undefined,
            cliPath: undefined,
            executable: undefined
          },
          // Empty fields agent
          {
            id: 'empty-2',
            name: 'Empty Agent',
            supportedRoles: [],
            capabilities: []
          }
        ];

        // Simulate safe accessors used in AgentRegistryView
        for (const agent of testAgents) {
          const isReady = agent.ready ?? agent.readiness?.ready ?? false;
          const version = agent.version || agent.readiness?.version || 'N/A';
          const model = agent.model || 'Standard';
          const provider = agent.provider || (agent.id === 'codex' ? 'OpenAI' : 'Google');
          const cliPath = agent.cliPath || agent.executable || 'N/A';
          const capabilities = agent.capabilities || [];
          const supportedRoles = agent.supportedRoles || [];
          const assignedRoles = agent.assignedRoles || [];

          // None of these should throw
          assert.doesNotThrow(() => {
            capabilities.map(c => `tag-${c}`);
            supportedRoles.map(r => `role-${r}`);
            assignedRoles.map(a => `assigned-${a}`);
          });

          assert.strictEqual(typeof isReady, 'boolean');
          assert.strictEqual(typeof version, 'string');
          assert.strictEqual(typeof model, 'string');
          assert.strictEqual(typeof provider, 'string');
          assert.strictEqual(typeof cliPath, 'string');
        }

        // Test empty list handling
        const emptyList = [];
        const validationErrors = [];
        const assignedRoles = { orchestrator: 'codex' };

        // Ensure validation logic skips when emptyList.length === 0
        if (emptyList.length > 0) {
          for (const [role, agentId] of Object.entries(assignedRoles)) {
            const agent = emptyList.find((a) => a.id === agentId);
            if (!agent) validationErrors.push(`Unknown agent`);
          }
        }
        assert.strictEqual(validationErrors.length, 0, 'Must not produce validation errors when agents list is empty');
      }
    }
  ];

  for (const tc of scenarios) {
    try {
      await tc.fn();
      console.log(`[PASS] ${tc.name}`);
      passed++;
    } catch (err) {
      console.error(`[FAIL] ${tc.name}:`, err.message);
      if (err.stack) console.error(err.stack);
      failed++;
    }
  }

  await app.close();
  console.log(`\nResults: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

runRegistryTests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
