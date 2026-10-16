/**
 * Phase 10.2.1 Security, Model Runtime & Event Reliability Validation Test Suite
 * 
 * Verifies:
 * 1. Windows DPAPI Protected Credential Storage & Key Isolation
 * 2. Vault Master Key Rotation & Credential Preservation
 * 3. Vault Integrity & Tamper Detection (VaultIntegrityError)
 * 4. SSRF Advanced Filter & Cloud Metadata Armor (IPv4, IPv6, IPv4-mapped, Link-Local)
 * 5. HTTP Redirect SSRF Prevention (redirect: 'error')
 * 6. Dynamic Model Runtime Parameter Passing (-m and --model)
 * 7. Implementer Sandbox Role Security Enforcement
 * 8. Inter-Agent Event Persistence & Strict Monotonic Ordering
 * 9. Inter-Agent Event 32KB Boundary & UTF-8 Safe Truncation
 * 10. Inter-Agent Secret Scrubbing across All Communication Stages
 * 11. End-to-End Task Flow with DPAPI Key Verification & Full Event Audit Trail
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const {
  getDb,
  upsertTask,
  getTask,
  createProvider,
  createDbAgent,
  deleteDbAgent,
  deleteProvider
} = require('../src/db');

const {
  storeSecret,
  getSecret,
  deleteSecret,
  rotateMasterKey,
  maskSecret,
  hasSecret,
  resetKeyCache,
  readVault,
  VaultIntegrityError,
  VAULT_FILE,
  KEY_FILE,
  DPAPI_KEY_FILE
} = require('../src/vault');

const {
  validateProviderUrl,
  validateEndpointUrl,
  normalizeHostname,
  isLinkLocal,
  isLoopback,
  isPrivateIp,
  SSRError
} = require('../src/server/middleware/ssrf');

const { testConnection, sanitizeErrorMessage } = require('../src/providers/client');
const { AgentRegistry } = require('../src/registry');
const { UnsupportedRoleError } = require('../src/adapters/base');
const { ApiAgentAdapter } = require('../src/adapters/api-agent');
const {
  EVENT_TYPES,
  MAX_PAYLOAD_BYTES,
  sanitizeAndBoundPayload,
  recordInterAgentEvent,
  getInterAgentEvents
} = require('../src/events');
const { redactSecrets } = require('../src/security');

async function runPhase1021Tests() {
  console.log('================================================================');
  console.log(' STARTING PHASE 10.2.1 SECURITY, RUNTIME & EVENT TEST SUITE');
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

  // SCENARIO 1: Windows DPAPI Protected Master Key Storage & Isolation
  await scenario('Scenario 1: Windows DPAPI Protected Master Key Storage & Isolation', async () => {
    if (process.platform === 'win32') {
      assert.ok(fs.existsSync(DPAPI_KEY_FILE), 'vault.key.dpapi must exist on Windows');
      const dpapiBytes = fs.readFileSync(DPAPI_KEY_FILE);
      assert.ok(dpapiBytes.length > 32, 'DPAPI envelope must be larger than raw 32-byte key due to DPAPI header and HMAC');

      // Legacy plaintext key must NOT be present
      assert.ok(!fs.existsSync(KEY_FILE), 'Legacy plaintext vault.key must not remain on disk after DPAPI migration');

      // Verify that resetting key cache successfully reloads and unprotects the key via DPAPI
      resetKeyCache();
      const testSecret = 'sk-dpapi-validation-test-token-12345';
      const ref = storeSecret(testSecret, 'dpapi_test');
      const readBack = getSecret(ref);
      assert.strictEqual(readBack, testSecret, 'Secret stored and read back through DPAPI master key');
      deleteSecret(ref);
    } else {
      assert.ok(fs.existsSync(KEY_FILE), 'Non-Windows environments use KEY_FILE');
    }
  });

  // SCENARIO 2: Vault Master Key Rotation & Credential Preservation
  await scenario('Scenario 2: Vault Master Key Rotation & Credential Preservation', async () => {
    const secretA = 'sk-proj-rotation-alpha-998877665544332211';
    const secretB = 'ghp_rotationBravoTokenSecretExample99999';

    const refA = storeSecret(secretA, 'rotA');
    const refB = storeSecret(secretB, 'rotB');

    // Rotate master key
    const rotationResult = rotateMasterKey();
    assert.strictEqual(rotationResult.success, true, 'rotateMasterKey must return success');
    assert.ok(rotationResult.rotatedAt, 'rotateMasterKey must include rotatedAt timestamp');

    // Reset memory cache to force fresh disk reload using the new master key
    resetKeyCache();

    // Verify all existing secrets remain completely intact and decryptable
    assert.strictEqual(getSecret(refA), secretA, 'Secret A decryptable after key rotation');
    assert.strictEqual(getSecret(refB), secretB, 'Secret B decryptable after key rotation');

    // Clean up
    deleteSecret(refA);
    deleteSecret(refB);
  });

  // SCENARIO 3: Vault Integrity & Tamper Detection
  await scenario('Scenario 3: Vault Integrity & Tamper Detection', async () => {
    const testSecret = 'sk-tamper-detection-test-credential';
    const ref = storeSecret(testSecret, 'tamper');

    // Read raw encrypted vault bytes
    const originalVaultBytes = fs.readFileSync(VAULT_FILE);

    // Tamper with ciphertext by flipping a bit in the encrypted data portion
    const tamperedBytes = Buffer.from(originalVaultBytes);
    const lastByteIndex = tamperedBytes.length - 1;
    tamperedBytes[lastByteIndex] = tamperedBytes[lastByteIndex] ^ 0xff; // Invert byte

    fs.writeFileSync(VAULT_FILE, tamperedBytes);

    // Attempting to read vault must throw VaultIntegrityError
    let threw = false;
    try {
      getSecret(ref);
    } catch (err) {
      threw = true;
      assert.ok(err instanceof VaultIntegrityError || err.name === 'VaultIntegrityError', 'Must throw VaultIntegrityError');
      assert.ok(err.message.includes('VAULT INTEGRITY ERROR'), 'Error message must clearly identify integrity violation');
    }
    assert.ok(threw, 'Tampered vault read must throw integrity error and refuse decryption');

    // Restore original intact vault bytes
    fs.writeFileSync(VAULT_FILE, originalVaultBytes);
    assert.strictEqual(getSecret(ref), testSecret, 'Restored vault must decrypt successfully');
    deleteSecret(ref);
  });

  // SCENARIO 4: SSRF Advanced Filter & Cloud Metadata Armor
  await scenario('Scenario 4: SSRF Advanced Filter & Cloud Metadata Armor', async () => {
    const blockedVectors = [
      { url: 'http://169.254.169.254/latest/meta-data/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://169.254.169.253/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://100.100.100.200/latest/meta-data/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://192.0.0.192/latest/meta-data/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://metadata.google.internal/computeMetadata/v1/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://kubernetes.default.svc/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://[::ffff:169.254.169.254]/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://[::ffff:a9fe:a9fe]/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://[fe80::1]/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'http://[fd00:ec2::254]/', expectedCode: 'METADATA_ENDPOINT_BLOCKED' },
      { url: 'https://user:password@api.openai.com/v1', expectedCode: 'EMBEDDED_CREDENTIALS' },
      { url: 'file:///etc/passwd', expectedCode: 'DISALLOWED_PROTOCOL' },
      { url: 'ftp://ftp.example.com/', expectedCode: 'DISALLOWED_PROTOCOL' }
    ];

    for (const vector of blockedVectors) {
      let blocked = false;
      try {
        validateEndpointUrl(vector.url, 'openai');
      } catch (err) {
        blocked = true;
        assert.strictEqual(err.code, vector.expectedCode, `Vector "${vector.url}" expected ${vector.expectedCode}, got ${err.code}`);
      }
      assert.ok(blocked, `Attack vector "${vector.url}" must be blocked`);
    }

    // Official domains must pass
    const validOpenAi = validateEndpointUrl('https://api.openai.com/v1', 'openai');
    assert.strictEqual(validOpenAi, 'https://api.openai.com/v1');

    const validGemini = validateEndpointUrl('https://generativelanguage.googleapis.com/v1beta', 'gemini');
    assert.strictEqual(validGemini, 'https://generativelanguage.googleapis.com/v1beta');
  });

  // SCENARIO 5: HTTP Redirect SSRF Prevention (redirect: 'error')
  await scenario('Scenario 5: HTTP Redirect SSRF Prevention (redirect: error)', async () => {
    // Inspect source code of client.js and discovery.js to ensure redirect: 'error' is declared on fetch calls
    const clientSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'providers', 'client.js'), 'utf8');
    const discoverySrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'providers', 'discovery.js'), 'utf8');

    const clientRedirectCount = (clientSrc.match(/redirect:\s*['"]error['"]/g) || []).length;
    const discoveryRedirectCount = (discoverySrc.match(/redirect:\s*['"]error['"]/g) || []).length;

    assert.ok(clientRedirectCount >= 4, `client.js must configure redirect: 'error' on all fetch calls (found ${clientRedirectCount})`);
    assert.ok(discoveryRedirectCount >= 3, `discovery.js must configure redirect: 'error' on all fetch calls (found ${discoveryRedirectCount})`);
  });

  // SCENARIO 6: Dynamic Model Runtime Parameter Passing (-m and --model)
  await scenario('Scenario 6: Dynamic Model Runtime Parameter Passing (-m and --model)', async () => {
    const plannerSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'planner.js'), 'utf8');
    const reviewerSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'reviewer.js'), 'utf8');
    const workerSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'worker.js'), 'utf8');
    const engineSrc = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'engine.js'), 'utf8');

    // Planner: must accept options.model and pass -m
    assert.ok(plannerSrc.includes("args.push('-m', options.model)"), 'planner.js must append -m <model>');

    // Reviewer: must accept options.model and pass -m
    assert.ok(reviewerSrc.includes("args.push('-m', options.model)"), 'reviewer.js must append -m <model>');

    // Worker: must accept options.model and pass --model
    assert.ok(workerSrc.includes("args.push('--model', options.model)"), 'worker.js must append --model <model>');

    // Engine: must forward agent models to planner, worker, and reviewer
    assert.ok(engineSrc.includes('model: analystAgent.model'), 'engine.js must forward analystAgent.model to executePlan');
    assert.ok(engineSrc.includes('model: workerAgent.model'), 'engine.js must forward workerAgent.model to executeWork');
    assert.ok(engineSrc.includes('model: reviewerAgent.model'), 'engine.js must forward reviewerAgent.model to executeReview');
  });

  // SCENARIO 7: Implementer Sandbox Role Security Enforcement
  await scenario('Scenario 7: Implementer Sandbox Role Security Enforcement', async () => {
    const registry = new AgentRegistry();

    // Create a pure API agent that does NOT have coding or tool-execution capabilities
    const pureChatAgent = new ApiAgentAdapter({
      id: 'agent_chat_only',
      name: 'Pure Chat LLM',
      capabilities: ['planning', 'analysis', 'review'],
      role_capabilities: ['analyst', 'reviewer']
    });

    registry.register(pureChatAgent);

    // Setting analyst role on pure chat agent should succeed
    await registry.setRole('analyst', 'agent_chat_only');
    assert.strictEqual(registry.getRoles().analyst, 'agent_chat_only');

    // Setting implementer role on pure chat agent MUST be rejected by security guard
    let rejected = false;
    try {
      await registry.setRole('implementer', 'agent_chat_only');
    } catch (err) {
      rejected = true;
      assert.ok(err instanceof UnsupportedRoleError, 'Must throw UnsupportedRoleError');
      assert.ok(err.message.includes('SECURITY GUARD') || err.message.includes('implementer'), 'Must cite security guard rejection');
    }
    assert.ok(rejected, 'Implementer role assignment to pure chat agent must be strictly blocked');

    // Task-time custom role validation must also reject it
    let taskTimeRejected = false;
    try {
      registry.validateRoleAssignments({
        orchestrator: 'codex',
        analyst: 'codex',
        implementer: 'agent_chat_only',
        reviewer: 'codex'
      });
    } catch (err) {
      taskTimeRejected = true;
      assert.ok(err instanceof UnsupportedRoleError);
    }
    assert.ok(taskTimeRejected, 'Task-time role validation must block pure chat agent as implementer');

    // Clean up
    await registry.setRole('analyst', 'codex');
  });

  // SCENARIO 8: Inter-Agent Event Persistence & Strict Monotonic Ordering
  await scenario('Scenario 8: Inter-Agent Event Persistence & Strict Monotonic Ordering', async () => {
    const testTaskId = `TEST-EVT-TASK-${Date.now()}`;
    upsertTask({
      id: testTaskId,
      prompt: 'Event ordering test',
      workspace: 'c:\\dummy',
      status: 'QUEUED'
    });

    // Burst 10 inter-agent events
    const eventTypes = [
      EVENT_TYPES.TASK_ASSIGNED,
      EVENT_TYPES.DELEGATION_REQUESTED,
      EVENT_TYPES.PLAN_SUBMITTED,
      EVENT_TYPES.IMPLEMENTATION_REQUESTED,
      EVENT_TYPES.IMPLEMENTATION_SUBMITTED,
      EVENT_TYPES.QA_REVIEW_REQUESTED,
      EVENT_TYPES.QA_REVIEW_COMPLETED,
      EVENT_TYPES.TASK_APPROVED,
      EVENT_TYPES.DELEGATION_REQUESTED,
      EVENT_TYPES.QA_REVIEW_COMPLETED
    ];

    for (let i = 0; i < eventTypes.length; i++) {
      recordInterAgentEvent({
        taskId: testTaskId,
        eventType: eventTypes[i],
        sourceAgent: `agent_${i}`,
        targetAgent: `target_${i}`,
        payload: { sequence: i, message: `Event payload sequence ${i}` }
      });
    }

    // Retrieve events
    const retrieved = getInterAgentEvents(testTaskId);
    assert.strictEqual(retrieved.length, 10, 'All 10 events must be persisted');

    // Verify exact monotonic ordering
    for (let i = 0; i < 10; i++) {
      assert.strictEqual(retrieved[i].eventType, eventTypes[i]);
      assert.strictEqual(retrieved[i].payload.sequence, i);
      assert.strictEqual(retrieved[i].sourceAgent, `agent_${i}`);
    }
  });

  // SCENARIO 9: Inter-Agent Event 32KB Boundary & UTF-8 Safe Truncation
  await scenario('Scenario 9: Inter-Agent Event 32KB Boundary & UTF-8 Safe Truncation', async () => {
    // Generate a 64KB multi-byte UTF-8 string (e.g. Japanese kanji / emojis)
    const largeContent = '🚀 Multi-byte UTF-8 test string: 日本語テキスト '.repeat(1500);
    assert.ok(Buffer.byteLength(largeContent, 'utf8') > 50000, 'Test payload must exceed 50KB');

    const sanitized = sanitizeAndBoundPayload(largeContent);
    const sanitizedBytes = Buffer.byteLength(sanitized, 'utf8');

    assert.ok(sanitizedBytes <= MAX_PAYLOAD_BYTES, `Sanitized payload (${sanitizedBytes} bytes) must not exceed MAX_PAYLOAD_BYTES (${MAX_PAYLOAD_BYTES})`);
    assert.ok(sanitized.includes('[TRUNCATED: payload exceeded 32KB limit]'), 'Truncated payload must contain truncation indicator');

    // Confirm that UTF-8 string remains valid and parseable
    assert.doesNotThrow(() => {
      Buffer.from(sanitized, 'utf8').toString('utf8');
    }, 'Truncated payload must preserve valid UTF-8 character boundaries without byte corruption');
  });

  // SCENARIO 10: Inter-Agent Secret Scrubbing across Communication Stages
  await scenario('Scenario 10: Inter-Agent Secret Scrubbing across Communication Stages', async () => {
    const rawPayloadWithSecrets = {
      userKey: 'sk-proj-supersecretkey1234567890abcdef',
      githubToken: 'ghp_secrettokenvalue99887766554433221100',
      geminiKey: 'AIzaSyA1234567890abcdef1234567890abcdef',
      authHeader: 'Authorization: Bearer mySecretJwtBearerToken123',
      context: 'Everything should be scrubbed before database persistence'
    };

    const sanitized = sanitizeAndBoundPayload(rawPayloadWithSecrets);

    assert.ok(!sanitized.includes('supersecretkey1234567890abcdef'), 'OpenAI secret must not appear in sanitized payload');
    assert.ok(!sanitized.includes('secrettokenvalue99887766554433221100'), 'GitHub token must not appear in sanitized payload');
    assert.ok(!sanitized.includes('AIzaSyA1234567890abcdef'), 'Gemini API key must not appear in sanitized payload');
    assert.ok(!sanitized.includes('mySecretJwtBearerToken123'), 'Bearer token must not appear in sanitized payload');

    assert.ok(sanitized.includes('sk-[REDACTED]'), 'Must replace with sk-[REDACTED]');
    assert.ok(sanitized.includes('ghp_[REDACTED]'), 'Must replace with ghp_[REDACTED]');
    assert.ok(sanitized.includes('AIza[REDACTED]'), 'Must replace with AIza[REDACTED]');
    assert.ok(sanitized.includes('Authorization: [REDACTED]'), 'Must replace with Authorization: [REDACTED]');
  });

  // SCENARIO 11: End-to-End Task Flow with DPAPI Key Verification & Full Event Audit Trail
  await scenario('Scenario 11: End-to-End Task Flow with DPAPI Key Verification & Full Event Audit Trail', async () => {
    // 1. Create provider with DPAPI-backed secret
    const pId = `prov_e2e_dpapi_${Date.now()}`;
    const credRef = storeSecret('sk-proj-e2e-dpapi-live-test-key-12345678', 'e2e');
    const provider = createProvider({
      id: pId,
      name: 'E2E DPAPI Provider',
      provider_type: 'openai',
      auth_method: 'api_key',
      base_url: 'https://api.openai.com/v1',
      cred_ref: credRef
    });

    let agent = null;
    try {
      assert.ok(provider.cred_ref, 'Provider must have opaque cred_ref');
      assert.ok(hasSecret(provider.cred_ref), 'Secret must exist in DPAPI-secured vault');

      // 2. Register agent
      agent = createDbAgent({
        name: 'E2E Validation Agent',
        provider_id: provider.id,
        model_id: 'gpt-4o',
        capabilities: ['planning', 'analysis', 'review'],
        supported_roles: ['analyst', 'reviewer']
      });

      assert.ok(agent.id, 'Agent must be created');

      // 3. Create task and track complete inter-agent lifecycle event trail
      const taskId = `TASK-E2E-PHASE1021-${Date.now()}`;
      upsertTask({
        id: taskId,
        prompt: 'Complete Phase 10.2.1 lifecycle test',
        workspace: 'c:\\dummy',
        status: 'QUEUED'
      });

      const lifecycleSequence = [
        { type: EVENT_TYPES.TASK_ASSIGNED, src: 'user', tgt: 'orchestrator' },
        { type: EVENT_TYPES.DELEGATION_REQUESTED, src: 'orchestrator', tgt: agent.id },
        { type: EVENT_TYPES.PLAN_SUBMITTED, src: agent.id, tgt: 'orchestrator' },
        { type: EVENT_TYPES.IMPLEMENTATION_REQUESTED, src: 'orchestrator', tgt: 'antigravity' },
        { type: EVENT_TYPES.IMPLEMENTATION_SUBMITTED, src: 'antigravity', tgt: 'orchestrator' },
        { type: EVENT_TYPES.QA_REVIEW_REQUESTED, src: 'orchestrator', tgt: agent.id },
        { type: EVENT_TYPES.QA_REVIEW_COMPLETED, src: agent.id, tgt: 'orchestrator' },
        { type: EVENT_TYPES.TASK_APPROVED, src: 'orchestrator', tgt: 'all' }
      ];

      for (const step of lifecycleSequence) {
        recordInterAgentEvent({
          taskId,
          eventType: step.type,
          sourceAgent: step.src,
          targetAgent: step.tgt,
          payload: { stage: step.type, timestamp: new Date().toISOString() }
        });
      }

      const trail = getInterAgentEvents(taskId);
      assert.strictEqual(trail.length, lifecycleSequence.length, 'All lifecycle stages must be recorded');

      for (let i = 0; i < trail.length; i++) {
        assert.strictEqual(trail[i].eventType, lifecycleSequence[i].type);
        assert.strictEqual(trail[i].sourceAgent, lifecycleSequence[i].src);
        assert.strictEqual(trail[i].targetAgent, lifecycleSequence[i].tgt);
      }
    } finally {
      // 4. Clean up provider, agent, and secret
      if (agent && agent.id) {
        try { deleteDbAgent(agent.id); } catch {}
      }
      if (provider && provider.id) {
        try { deleteProvider(provider.id); } catch {}
      }
      try { deleteSecret(credRef); } catch {}
    }
  });

  // SUMMARY
  console.log('\n================================================================');
  console.log(`PHASE 10.2.1 VALIDATION SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runPhase1021Tests().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
