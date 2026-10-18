/**
 * Provider & Model Management Routes
 * Enforces SSRF validation, vault credential isolation, and dependency checking on deletion.
 */

const {
  listProviders,
  getProvider,
  createProvider,
  updateProvider,
  deleteProvider,
  listModels,
  deleteModel,
  upsertModel,
  getDb
} = require('../../db');
const { storeSecret, deleteSecret } = require('../../vault');
const { validateProviderUrl } = require('../middleware/ssrf');
const { testConnection } = require('../../providers/client');
const { discoverModels } = require('../../providers/discovery');
const { defaultProviderResolver } = require('../../provider-resolver');

const VALID_PROVIDER_TYPES = ['openai', 'gemini', 'anthropic', 'openai-compatible', 'local', 'cli'];

async function providerRoutes(fastify, options) {
  /**
   * GET /api/providers
   * Returns registered API and CLI providers.
   */
  fastify.get('/api/providers', async (req, reply) => {
    const providers = listProviders();
    const enriched = providers.map(p => {
      const models = listModels(p.id);
      return {
        id: p.id,
        name: p.name,
        provider_type: p.provider_type,
        base_url: p.base_url,
        cred_ref: p.cred_ref,
        has_secret: Boolean(p.cred_ref),
        is_active: Boolean(p.is_active),
        created_at: p.created_at,
        modelsCount: models.length
      };
    });
    return { providers: enriched };
  });

  /**
   * POST /api/providers
   * Registers a new provider with optional API key stored in encrypted vault.
   */
  fastify.post('/api/providers', async (req, reply) => {
    const body = req.body || {};
    const { name, provider_type, base_url, api_key } = body;

    if (!name || typeof name !== 'string' || !name.trim()) {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: 'Field "name" is required.' });
      return;
    }

    if (!provider_type || !VALID_PROVIDER_TYPES.includes(provider_type)) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `Field "provider_type" must be one of: ${VALID_PROVIDER_TYPES.join(', ')}`
      });
      return;
    }

    let normalizedUrl = (base_url || '').trim();
    if (provider_type !== 'cli') {
      try {
        if (!normalizedUrl) {
          if (provider_type === 'openai') normalizedUrl = 'https://api.openai.com/v1';
          else if (provider_type === 'gemini') normalizedUrl = 'https://generativelanguage.googleapis.com/v1beta';
          else if (provider_type === 'anthropic') normalizedUrl = 'https://api.anthropic.com/v1';
          else if (provider_type === 'local') normalizedUrl = 'http://127.0.0.1:11434/v1';
          else {
            reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: 'Field "base_url" is required for custom provider.' });
            return;
          }
        }
        validateProviderUrl(normalizedUrl, provider_type);
      } catch (err) {
        reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: err.message });
        return;
      }
    }

    let credRef = null;
    if (api_key && typeof api_key === 'string' && api_key.trim()) {
      try {
        credRef = storeSecret(api_key.trim());
      } catch (err) {
        reply.code(500).send({ statusCode: 500, error: 'Internal Server Error', message: `Vault encryption failed: ${err.message}` });
        return;
      }
    }

    const providerId = body.id || `prov_${provider_type}_${Date.now().toString(36)}`;

    try {
      createProvider({
        id: providerId,
        name: name.trim(),
        provider_type,
        base_url: normalizedUrl,
        cred_ref: credRef,
        is_active: 1
      });

      const created = getProvider(providerId);

      // Attempt initial model discovery in background/safely
      try {
        await discoverModels(created);
      } catch (discoveryErr) {
        // Discovery failure does not prevent provider creation
      }

      reply.code(201).send({
        success: true,
        provider: {
          id: created.id,
          name: created.name,
          provider_type: created.provider_type,
          base_url: created.base_url,
          cred_ref: created.cred_ref,
          has_secret: Boolean(created.cred_ref),
          is_active: Boolean(created.is_active)
        }
      });
    } catch (err) {
      if (credRef) deleteSecret(credRef);
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: err.message });
    }
  });

  /**
   * POST /api/providers/:id/test
   * Tests connectivity to a provider.
   */
  fastify.post('/api/providers/:id/test', async (req, reply) => {
    const { id } = req.params;
    const provider = getProvider(id);
    if (!provider) {
      reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Provider "${id}" not found.` });
      return;
    }

    const body = req.body || {};
    const explicitKey = body.api_key ? String(body.api_key).trim() : null;

    const result = await testConnection(provider, explicitKey);
    return result;
  });

  /**
   * POST /api/providers/:id/credentials
   * Updates or rotates provider credentials in the local vault.
   */
  fastify.post('/api/providers/:id/credentials', async (req, reply) => {
    const { id } = req.params;
    const provider = getProvider(id);
    if (!provider) {
      reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Provider "${id}" not found.` });
      return;
    }

    const body = req.body || {};
    if (!body.api_key || typeof body.api_key !== 'string' || !body.api_key.trim()) {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: 'Field "api_key" is required.' });
      return;
    }

    const oldRef = provider.cred_ref;
    const newRef = storeSecret(body.api_key.trim());

    updateProvider(id, { cred_ref: newRef });
    if (oldRef) {
      try { deleteSecret(oldRef); } catch {}
    }

    return {
      success: true,
      providerId: id,
      cred_ref: newRef,
      has_secret: true
    };
  });

  /**
   * DELETE /api/providers/:id
   * Removes a provider if no agents depend on it.
   */
  fastify.delete('/api/providers/:id', async (req, reply) => {
    const { id } = req.params;
    const provider = getProvider(id);
    if (!provider) {
      reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Provider "${id}" not found.` });
      return;
    }

    // Dependency check: agents
    const db = getDb();
    const dependentAgents = db.prepare('SELECT id, name FROM agents WHERE provider_id = ?').all(id);
    if (dependentAgents.length > 0) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `Cannot delete provider "${id}": agents [${dependentAgents.map(a => a.id).join(', ')}] depend on it. Remove or reassign these agents first.`
      });
      return;
    }

    // Clean up vault secret
    if (provider.cred_ref) {
      try { deleteSecret(provider.cred_ref); } catch {}
    }

    deleteProvider(id);

    return {
      success: true,
      deletedId: id
    };
  });

  /**
   * GET /api/providers/:id/models
   * Retrieves cached models for a provider.
   */
  fastify.get('/api/providers/:id/models', async (req, reply) => {
    const { id } = req.params;
    const provider = getProvider(id);
    if (!provider) {
      reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Provider "${id}" not found.` });
      return;
    }

    const models = listModels(id);
    return {
      providerId: id,
      models
    };
  });

  /**
   * POST /api/providers/:id/models/refresh
   * Dynamically queries the provider for available models and updates cache.
   */
  fastify.post('/api/providers/:id/models/refresh', async (req, reply) => {
    const { id } = req.params;
    const provider = getProvider(id);
    if (!provider) {
      reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Provider "${id}" not found.` });
      return;
    }

    try {
      const models = await discoverModels(provider);
      return {
        success: true,
        providerId: id,
        models
      };
    } catch (err) {
      reply.code(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Model discovery failed: ${err.message}`
      });
    }
  });

  /**
   * GET /api/providers/runtimes
   * Returns current CLI executable paths, versions, discovery sources, and health statuses.
   */
  fastify.get('/api/providers/runtimes', async (req, reply) => {
    const codex = await defaultProviderResolver.checkHealth('codex');
    const antigravity = await defaultProviderResolver.checkHealth('antigravity');
    const auditLog = defaultProviderResolver.getAuditLog();

    return {
      success: true,
      runtimes: [codex, antigravity],
      auditLog: auditLog.slice(0, 10)
    };
  });

  /**
   * POST /api/providers/runtimes/:id/detect
   * Safely scans known installation paths and PATH for candidates.
   */
  fastify.post('/api/providers/runtimes/:id/detect', async (req, reply) => {
    const { id } = req.params;
    if (id !== 'codex' && id !== 'antigravity') {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: `Invalid provider "${id}". Supported: codex, antigravity.` });
      return;
    }

    const candidates = await defaultProviderResolver.detectCandidates(id);
    return {
      success: true,
      providerId: id,
      count: candidates.length,
      candidates
    };
  });

  /**
   * POST /api/providers/runtimes/:id/test
   * Runs a bounded probe on an executable candidate path.
   */
  fastify.post('/api/providers/runtimes/:id/test', async (req, reply) => {
    const { id } = req.params;
    const { path: candidatePath } = req.body || {};

    if (!candidatePath || typeof candidatePath !== 'string') {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: 'Field "path" is required.' });
      return;
    }

    const testRes = await defaultProviderResolver.testCandidate(candidatePath);
    return {
      success: testRes.ok,
      providerId: id,
      result: testRes
    };
  });

  /**
   * POST /api/providers/runtimes/:id/configure
   * Configures a custom executable path or toggles automatic discovery.
   */
  fastify.post('/api/providers/runtimes/:id/configure', async (req, reply) => {
    const { id } = req.params;
    if (id !== 'codex' && id !== 'antigravity') {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: `Invalid provider "${id}". Supported: codex, antigravity.` });
      return;
    }

    try {
      const result = await defaultProviderResolver.configureProvider(id, req.body || {});
      return result;
    } catch (err) {
      reply.code(400).send({
        statusCode: 400,
        error: err.failureCode || 'ConfigurationError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/providers/runtimes/:id/reset
   * Resets provider to automatic discovery mode.
   */
  fastify.post('/api/providers/runtimes/:id/reset', async (req, reply) => {
    const { id } = req.params;
    if (id !== 'codex' && id !== 'antigravity') {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: `Invalid provider "${id}". Supported: codex, antigravity.` });
      return;
    }

    const result = await defaultProviderResolver.resetProvider(id);
    return result;
  });

  /**
   * GET /api/providers/runtimes/audit-log
   * Retrieves provider configuration history.
   */
  fastify.get('/api/providers/runtimes/audit-log', async (req, reply) => {
    return {
      success: true,
      history: defaultProviderResolver.getAuditLog()
    };
  });
}

module.exports = providerRoutes;
