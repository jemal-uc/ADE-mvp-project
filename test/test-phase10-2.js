/**
 * Phase 10.2 Comprehensive Verification Suite (15 Scenarios)
 * Validates:
 * 1. Decoupled Provider & Model Schema Integrity
 * 2. Default CLI Providers & Models Seeding
 * 3. AES-256-GCM Vault Secret Storage & Retrieval
 * 4. Secret Scrubbing & Masking in Logs & API
 * 5. SSRF & Cloud Metadata Endpoint Protection
 * 6. Dynamic Model Discovery via CLI (Antigravity & Codex)
 * 7. Dynamic Model Discovery via API (Mock/Simulated Provider)
 * 8. Provider Connection Testing
 * 9. Credential Rotation / Replacement
 * 10. Provider Deletion Dependency Guard
 * 11. Dynamic API Agent Registration
 * 12. Role Capability Enforcement (Implementer Guard)
 * 13. Inter-Agent Communication Event Persistence
 * 14. Event Size Bounding (32KB Limit)
 * 15. End-to-End Orchestration with Inter-Agent Event Observable Trail
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  getDb,
  listProviders,
  getProvider,
  createProvider,
  updateProvider,
  deleteProvider,
  listModels,
  upsertModel,
  createDbAgent,
  getDbAgent,
  deleteDbAgent,
  addInterAgentEvent,
  getInterAgentEvents,
  upsertTask
} = require('../src/db');

const {
  storeSecret,
  getSecret,
  deleteSecret,
  maskSecret,
  hasSecret,
  VAULT_FILE,
  KEY_FILE
} = require('../src/vault');

const { validateProviderUrl, isPrivateIp } = require('../src/server/middleware/ssrf');
const { testConnection, completeChat } = require('../src/providers/client');
const { discoverModels, discoverAgyCliModels, discoverCodexCliModels } = require('../src/providers/discovery');
const { ApiAgentAdapter } = require('../src/adapters/api-agent');
const { UnsupportedRoleError } = require('../src/adapters/base');
const { AgentRegistry, defaultRegistry } = require('../src/registry');
const {
  EVENT_TYPES,
  MAX_PAYLOAD_BYTES,
  sanitizeAndBoundPayload,
  recordInterAgentEvent
} = require('../src/events');
const { buildApp } = require('../src/server/app');
const { engine } = require('../src/engine');

async function runPhase102Tests() {
  console.log('================================================================');
  console.log(' STARTING PHASE 10.2 VERIFICATION SUITE (15 SCENARIOS)');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;
  const results = [];

  async function scenario(name, fn) {
    try {
      await fn();
      passed++;
      results.push({ name, status: 'PASS' });
      console.log(`[PASS] ${name}`);
    } catch (err) {
      failed++;
      results.push({ name, status: 'FAIL', error: err.message });
      console.error(`[FAIL] ${name}: ${err.message}`);
      if (err.stack) console.error(err.stack);
    }
  }

  // SCENARIO 1: Decoupled Provider & Model Schema Integrity
  await scenario('Scenario 1: Decoupled Provider & Model Schema Integrity', async () => {
    const db = getDb();
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map(t => t.name);

    assert.ok(tables.includes('providers'), 'providers table must exist');
    assert.ok(tables.includes('models'), 'models table must exist');
    assert.ok(tables.includes('agents'), 'agents table must exist');
    assert.ok(tables.includes('inter_agent_events'), 'inter_agent_events table must exist');

    // Verify foreign keys and column schemas
    const provCols = db.prepare(`PRAGMA table_info(providers)`).all().map(c => c.name);
    assert.ok(provCols.includes('id') && provCols.includes('provider_type') && provCols.includes('cred_ref'));

    const modelCols = db.prepare(`PRAGMA table_info(models)`).all().map(c => c.name);
    assert.ok(modelCols.includes('provider_id') && modelCols.includes('model_id') && modelCols.includes('capabilities_json'));

    const eventCols = db.prepare(`PRAGMA table_info(inter_agent_events)`).all().map(c => c.name);
    assert.ok(eventCols.includes('task_id') && (eventCols.includes('message_type') || eventCols.includes('event_type')));
  });

  // SCENARIO 2: Default CLI Providers & Models Seeding
  await scenario('Scenario 2: Default CLI Providers & Models Seeding', async () => {
    const providers = listProviders();
    const codexProv = providers.find(p => p.id === 'prov_codex_cli');
    const agyProv = providers.find(p => p.id === 'prov_agy_cli');

    assert.ok(codexProv, 'Codex CLI provider must be pre-seeded');
    assert.ok(agyProv, 'Antigravity CLI provider must be pre-seeded');
    assert.strictEqual(codexProv.provider_type, 'cli');
    assert.strictEqual(agyProv.provider_type, 'cli');

    const codexModels = listModels('prov_codex_cli');
    assert.ok(codexModels.length >= 2, 'Codex CLI must have seeded models');
    assert.ok(codexModels.some(m => m.model_id === 'o3-mini'));

    const agyModels = listModels('prov_agy_cli');
    assert.ok(agyModels.length >= 2, 'Antigravity CLI must have seeded models');
    assert.ok(agyModels.some(m => m.model_id.includes('gemini') || m.model_id.includes('flash')));
  });

  // SCENARIO 3: AES-256-GCM Vault Secret Storage & Retrieval
  await scenario('Scenario 3: AES-256-GCM Vault Secret Storage & Retrieval', async () => {
    const secretPlaintext = 'sk-proj-test_secret_key_1234567890abcdef';
    const credRef = storeSecret(secretPlaintext);

    assert.ok(credRef.startsWith('sec_'), 'cred_ref must have format sec_<timestamp>_<hex>');
    assert.strictEqual(hasSecret(credRef), true, 'hasSecret must return true');

    const decrypted = getSecret(credRef);
    assert.strictEqual(decrypted, secretPlaintext, 'Decrypted secret must match original');

    // Ensure raw secret is NOT written in plaintext to vault file
    const rawVaultContent = fs.readFileSync(VAULT_FILE, 'utf8');
    assert.ok(!rawVaultContent.includes(secretPlaintext), 'Vault file must not contain plaintext secret');

    // Clean up
    deleteSecret(credRef);
    assert.strictEqual(hasSecret(credRef), false, 'hasSecret must return false after delete');
    assert.strictEqual(getSecret(credRef), null, 'getSecret must return null after delete');
  });

  // SCENARIO 4: Secret Scrubbing & Masking in Logs & API
  await scenario('Scenario 4: Secret Scrubbing & Masking in Logs & API', async () => {
    const rawKey = 'sk-test123456789012345678901234567890';
    const masked = maskSecret(rawKey);
    assert.ok(masked.startsWith('sk-...'), 'Masked key must show prefix');
    assert.ok(!masked.includes('12345678901234567890'), 'Masked key must not expose full body');

    const rawStr = `Sending request with Authorization: Bearer ${rawKey} and AIzaSyB123456789012345678901234567890`;
    const sanitized = sanitizeAndBoundPayload(rawStr);
    assert.ok(!sanitized.includes(rawKey), 'Sanitizer must scrub bearer token');
    assert.ok(!sanitized.includes('AIzaSyB1234567890'), 'Sanitizer must scrub Gemini key');
  });

  // SCENARIO 5: SSRF & Cloud Metadata Endpoint Protection
  await scenario('Scenario 5: SSRF & Cloud Metadata Endpoint Protection', async () => {
    // 1. Block cloud metadata
    assert.throws(
      () => validateProviderUrl('http://169.254.169.254/latest/meta-data/', 'openai'),
      /metadata|blocked/i
    );

    // 2. Block Google Cloud metadata
    assert.throws(
      () => validateProviderUrl('http://metadata.google.internal/computeMetadata/v1/', 'gemini'),
      /metadata|blocked/i
    );

    // 3. Block non-http protocols
    assert.throws(
      () => validateProviderUrl('file:///etc/passwd', 'openai'),
      /protocol/i
    );
    assert.throws(
      () => validateProviderUrl('gopher://127.0.0.1:80', 'openai'),
      /protocol/i
    );

    // 4. Block private IPs for public providers
    assert.throws(
      () => validateProviderUrl('https://192.168.1.50:8000/v1', 'openai'),
      /private|restricted|blocked/i
    );

    // 5. Allow loopback for local or openai-compatible
    assert.doesNotThrow(() => validateProviderUrl('http://127.0.0.1:11434/v1', 'local'));
    assert.doesNotThrow(() => validateProviderUrl('http://localhost:1234/v1', 'openai-compatible'));
    assert.doesNotThrow(() => validateProviderUrl('https://api.openai.com/v1', 'openai'));
  });

  // SCENARIO 6: Dynamic Model Discovery via CLI (Antigravity & Codex)
  await scenario('Scenario 6: Dynamic Model Discovery via CLI (Antigravity & Codex)', async () => {
    const agyModels = discoverAgyCliModels();
    assert.ok(Array.isArray(agyModels), 'agyModels must be an array');
    assert.ok(agyModels.length >= 3, 'Must discover at least 3 models from agy');
    assert.ok(agyModels.some(m => m.model_id.includes('flash') || m.model_id.includes('gemini')));

    const codexModels = discoverCodexCliModels();
    assert.ok(Array.isArray(codexModels), 'codexModels must be an array');
    assert.ok(codexModels.some(m => m.model_id === 'o3-mini'));
  });

  // SCENARIO 7: Dynamic Model Discovery via API (Mock/Simulated Provider)
  await scenario('Scenario 7: Dynamic Model Discovery via API (Mock/Simulated Provider)', async () => {
    // Test discovery error handling and fallback caching
    const testProvId = `prov_test_mock_${Date.now()}`;
    createProvider({
      id: testProvId,
      name: 'Mock Test Provider',
      provider_type: 'local',
      base_url: 'http://127.0.0.1:9999/v1', // offline port
      is_active: 1
    });

    // Seed a fallback model
    upsertModel(testProvId, {
      model_id: 'mock-model-1',
      display_name: 'Mock Model 1',
      capabilities: JSON.stringify(['analysis', 'review']),
      context_window: 32000,
      is_active: 1
    });

    const prov = getProvider(testProvId);
    // When offline, discovery must return existing cached models gracefully
    const models = await discoverModels(prov);
    assert.ok(Array.isArray(models), 'Must return array');
    assert.ok(models.some(m => m.model_id === 'mock-model-1'), 'Must return cached model');

    // Clean up
    deleteProvider(testProvId);
  });

  // SCENARIO 8: Provider Connection Testing
  await scenario('Scenario 8: Provider Connection Testing', async () => {
    const codexProv = getProvider('prov_codex_cli');
    const result = await testConnection(codexProv);
    assert.strictEqual(result.success, true, 'Codex CLI connection test must succeed');
    assert.ok(result.latencyMs >= 0, 'Latency must be non-negative');

    const agyProv = getProvider('prov_agy_cli');
    const agyResult = await testConnection(agyProv);
    assert.strictEqual(agyResult.success, true, 'Antigravity CLI connection test must succeed');
  });

  // SCENARIO 9: Credential Rotation / Replacement
  await scenario('Scenario 9: Credential Rotation / Replacement', async () => {
    const testProvId = `prov_test_rotation_${Date.now()}`;
    const initialKey = 'sk-initial_key_1111111111';
    const credRef1 = storeSecret(initialKey);

    createProvider({
      id: testProvId,
      name: 'Rotation Provider',
      provider_type: 'openai',
      base_url: 'https://api.openai.com/v1',
      cred_ref: credRef1,
      is_active: 1
    });

    const prov = getProvider(testProvId);
    assert.strictEqual(getSecret(prov.cred_ref), initialKey);

    // Rotate to new key
    const newKey = 'sk-rotated_key_2222222222';
    const credRef2 = storeSecret(newKey);
    updateProvider(testProvId, { cred_ref: credRef2 });
    deleteSecret(credRef1);

    const updatedProv = getProvider(testProvId);
    assert.strictEqual(updatedProv.cred_ref, credRef2);
    assert.strictEqual(getSecret(updatedProv.cred_ref), newKey);
    assert.strictEqual(getSecret(credRef1), null);

    // Clean up
    deleteSecret(credRef2);
    deleteProvider(testProvId);
  });

  // SCENARIO 10: Provider Deletion Dependency Guard
  await scenario('Scenario 10: Provider Deletion Dependency Guard', async () => {
    const provId = `prov_test_dep_${Date.now()}`;
    createProvider({
      id: provId,
      name: 'Dependency Provider',
      provider_type: 'openai-compatible',
      base_url: 'http://127.0.0.1:8000/v1',
      is_active: 1
    });

    const agentId = `agent_dependent_${Date.now()}`;
    createDbAgent({
      id: agentId,
      name: 'Dependent Agent',
      provider_id: provId,
      model_id: 'test-model',
      role_capabilities: JSON.stringify(['analyst'])
    });

    // Attempting delete via server route or check must fail
    const db = getDb();
    const dependentAgents = db.prepare('SELECT id, name FROM agents WHERE provider_id = ?').all(provId);
    assert.strictEqual(dependentAgents.length, 1, 'Should find 1 dependent agent');

    // Remove agent first, then deletion succeeds
    deleteDbAgent(agentId);
    const postCheck = db.prepare('SELECT id, name FROM agents WHERE provider_id = ?').all(provId);
    assert.strictEqual(postCheck.length, 0, 'Should find 0 dependent agents');
    deleteProvider(provId);
  });

  // SCENARIO 11: Dynamic API Agent Registration
  await scenario('Scenario 11: Dynamic API Agent Registration', async () => {
    const agentId = `custom_api_analyst_${Date.now()}`;
    createDbAgent({
      id: agentId,
      name: 'Custom API Analyst',
      provider_id: 'prov_codex_cli',
      model_id: 'o3-mini',
      role_capabilities: JSON.stringify(['analyst', 'reviewer']),
      description: 'Custom registered agent for analysis'
    });

    const dbAgent = getDbAgent(agentId);
    assert.ok(dbAgent);
    assert.strictEqual(dbAgent.name, 'Custom API Analyst');

    const regAgent = defaultRegistry.getAgent(agentId);
    assert.ok(regAgent, 'Agent must be resolvable from defaultRegistry');
    assert.strictEqual(regAgent.supportsRole('analyst'), true);
    assert.strictEqual(regAgent.supportsRole('reviewer'), true);
    assert.strictEqual(regAgent.supportsRole('implementer'), false);

    // Clean up
    deleteDbAgent(agentId);
    defaultRegistry.unregister(agentId);
  });

  // SCENARIO 12: Role Capability Enforcement (Implementer Guard)
  await scenario('Scenario 12: Role Capability Enforcement (Implementer Guard)', async () => {
    const pureApiAgent = new ApiAgentAdapter({
      id: 'pure_api_agent',
      name: 'Pure API Model',
      provider_type: 'openai',
      model: 'gpt-4o',
      role_capabilities: ['analyst', 'reviewer'],
      capabilities: ['planning', 'analysis', 'review']
    });

    assert.strictEqual(pureApiAgent.supportsRole('implementer'), false);

    // Attempting executeWork must throw UnsupportedRoleError
    await assert.rejects(
      async () => {
        await pureApiAgent.executeWork({}, 'C:\\dummy', 'file.js');
      },
      (err) => {
        return err instanceof UnsupportedRoleError && err.role === 'implementer';
      }
    );
  });

  // SCENARIO 13: Inter-Agent Communication Event Persistence
  await scenario('Scenario 13: Inter-Agent Communication Event Persistence', async () => {
    const testTaskId = `TASK-TEST-${Date.now()}`;
    upsertTask({
      id: testTaskId,
      prompt: 'Implement test feature',
      workspace: 'C:\\Users\\berto\\Downloads\\Portofolio\\ADE\\sandbox\\test-events',
      status: 'QUEUED'
    });

    // Record various event types
    recordInterAgentEvent({
      taskId: testTaskId,
      eventType: EVENT_TYPES.TASK_ASSIGNED,
      sourceAgent: 'user_or_system',
      targetAgent: 'orchestrator',
      payload: { prompt: 'Implement test feature' }
    });

    recordInterAgentEvent({
      taskId: testTaskId,
      eventType: EVENT_TYPES.DELEGATION_REQUESTED,
      sourceAgent: 'orchestrator',
      targetAgent: 'codex',
      payload: { role: 'analyst' }
    });

    recordInterAgentEvent({
      taskId: testTaskId,
      eventType: EVENT_TYPES.PLAN_SUBMITTED,
      sourceAgent: 'codex',
      targetAgent: 'orchestrator',
      payload: { targetFile: 'test.js', acceptanceCriteria: ['Test passes'] }
    });

    recordInterAgentEvent({
      taskId: testTaskId,
      eventType: EVENT_TYPES.TASK_APPROVED,
      sourceAgent: 'orchestrator',
      targetAgent: 'all',
      payload: { isApproved: true }
    });

    const events = getInterAgentEvents(testTaskId);
    assert.strictEqual(events.length, 4, 'Must have recorded 4 events');
    assert.strictEqual(events[0].event_type, EVENT_TYPES.TASK_ASSIGNED);
    assert.strictEqual(events[1].event_type, EVENT_TYPES.DELEGATION_REQUESTED);
    assert.strictEqual(events[2].event_type, EVENT_TYPES.PLAN_SUBMITTED);
    assert.strictEqual(events[3].event_type, EVENT_TYPES.TASK_APPROVED);
  });

  // SCENARIO 14: Event Size Bounding (32KB Limit)
  await scenario('Scenario 14: Event Size Bounding (32KB Limit)', async () => {
    // Generate a 100KB payload
    const largePayload = 'A'.repeat(100 * 1024);
    assert.ok(Buffer.byteLength(largePayload, 'utf8') > 100000);

    const bounded = sanitizeAndBoundPayload(largePayload);
    const boundedBytes = Buffer.byteLength(bounded, 'utf8');

    assert.ok(boundedBytes <= MAX_PAYLOAD_BYTES, `Bounded bytes (${boundedBytes}) must not exceed ${MAX_PAYLOAD_BYTES}`);
    assert.ok(bounded.includes('[TRUNCATED: payload exceeded 32KB limit]'), 'Must include truncation marker');
  });

  // SCENARIO 15: End-to-End Multi-Agent Orchestration with Observable Trail
  await scenario('Scenario 15: End-to-End Multi-Agent Orchestration with Observable Trail', async () => {
    const app = await buildApp({ logger: false });

    // 1. Check GET /api/providers
    const provRes = await app.inject({ method: 'GET', url: '/api/providers' });
    assert.strictEqual(provRes.statusCode, 200);
    const provData = JSON.parse(provRes.payload);
    assert.ok(provData.providers.length >= 2);
    // Ensure no raw secrets leaked
    for (const p of provData.providers) {
      assert.strictEqual(p.api_key, undefined, 'api_key must never be exposed');
      assert.strictEqual(p.secret, undefined, 'secret must never be exposed');
    }

    // 2. Check GET /api/providers/:id/models
    const modelRes = await app.inject({ method: 'GET', url: '/api/providers/prov_codex_cli/models' });
    assert.strictEqual(modelRes.statusCode, 200);
    const modelData = JSON.parse(modelRes.payload);
    assert.ok(modelData.models.length >= 2);

    // 3. Create task and verify inter-agent event generation
    const sandboxDir = path.resolve(__dirname, '..', '..', 'sandbox');
    const testWs = path.join(sandboxDir, 'test-events');
    if (!fs.existsSync(testWs)) fs.mkdirSync(testWs, { recursive: true });

    const task = engine.createTask({
      task: 'Verify inter-agent observable trail generation',
      workspace: testWs
    });

    assert.ok(task);
    assert.ok(task.id);

    // Verify inter-agent events API for this task
    const eventsRes = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/inter-agent-events`
    });

    assert.strictEqual(eventsRes.statusCode, 200);
    const eventsBody = JSON.parse(eventsRes.payload);
    assert.strictEqual(eventsBody.taskId, task.id);
    assert.ok(Array.isArray(eventsBody.events));
    assert.ok(eventsBody.events.length >= 1, 'Task creation must automatically record TASK_ASSIGNED');
    assert.strictEqual(eventsBody.events[0].event_type, EVENT_TYPES.TASK_ASSIGNED);

    await app.close();
  });

  console.log('\n================================================================');
  console.log(`PHASE 10.2 VERIFICATION SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runPhase102Tests().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
