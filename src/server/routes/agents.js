/**
 * Dynamic Agent Registry Routes
 * Supports listing, role assignment, custom agent creation, and removal.
 */

const { defaultRegistry } = require('../../registry');
const { getProvider, createDbAgent, deleteDbAgent, getDbAgent } = require('../../db');

async function agentRoutes(fastify, options) {
  /**
   * GET /api/agents
   * Returns registered agents, assigned roles, and supported roles.
   */
  fastify.get('/api/agents', async (req, reply) => {
    const agents = await defaultRegistry.listAgents();
    const currentRoles = defaultRegistry.getRoles();
    return {
      agents,
      currentRoles,
      supportedRoles: ['orchestrator', 'analyst', 'implementer', 'reviewer']
    };
  });

  /**
   * POST /api/agents
   * Registers a new custom agent mapped to a provider and model.
   */
  fastify.post('/api/agents', async (req, reply) => {
    const body = req.body || {};
    const { id, name, provider_id, model_id, role_capabilities, description } = body;

    if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9_\-]+$/.test(id)) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "id" is required and must be alphanumeric with dashes or underscores.'
      });
      return;
    }

    if (!name || typeof name !== 'string' || !name.trim()) {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: 'Field "name" is required.' });
      return;
    }

    if (!provider_id || typeof provider_id !== 'string') {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: 'Field "provider_id" is required.' });
      return;
    }

    const provider = getProvider(provider_id);
    if (!provider) {
      reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Provider "${provider_id}" does not exist.` });
      return;
    }

    if (!model_id || typeof model_id !== 'string') {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: 'Field "model_id" is required.' });
      return;
    }

    const roles = Array.isArray(role_capabilities) ? role_capabilities : ['analyst', 'reviewer'];

    // Role capability guard: implementation role requires tool-capable provider (e.g. CLI)
    if (roles.includes('implementer') && provider.provider_type !== 'cli') {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Cannot assign "implementer" role to an API agent without sandbox execution tools. Implementer requires a tool-capable CLI worker (e.g. Antigravity CLI).'
      });
      return;
    }

    try {
      createDbAgent({
        id,
        name: name.trim(),
        provider_id,
        model_id,
        role_capabilities: JSON.stringify(roles),
        description: description || ''
      });

      const loaded = defaultRegistry.getAgent(id);
      reply.code(201).send({
        success: true,
        agent: loaded ? loaded.toJSON() : { id, name, provider_id, model_id }
      });
    } catch (err) {
      reply.code(400).send({ statusCode: 400, error: 'Bad Request', message: err.message });
    }
  });

  /**
   * DELETE /api/agents/:id
   * Removes a registered agent.
   */
  fastify.delete('/api/agents/:id', async (req, reply) => {
    const { id } = req.params;
    const currentRoles = defaultRegistry.getRoles();

    // Check if active in any role
    const activeRoles = Object.entries(currentRoles)
      .filter(([_, agentId]) => agentId === id)
      .map(([role]) => role);

    if (activeRoles.length > 0) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `Cannot delete agent "${id}": currently assigned to role(s) [${activeRoles.join(', ')}]. Reassign roles first.`
      });
      return;
    }

    // Protect built-ins
    if (id === 'codex' || id === 'antigravity') {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `Built-in agent "${id}" cannot be deleted.`
      });
      return;
    }

    const dbAgent = getDbAgent(id);
    if (!dbAgent) {
      reply.code(404).send({ statusCode: 404, error: 'Not Found', message: `Agent "${id}" not found.` });
      return;
    }

    deleteDbAgent(id);
    defaultRegistry.unregister(id);

    return {
      success: true,
      deletedId: id
    };
  });

  /**
   * POST /api/agents/roles
   * Configures system role bindings to agents.
   */
  fastify.post('/api/agents/roles', async (req, reply) => {
    const body = req.body || {};
    if (!body.roles || typeof body.roles !== 'object') {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Request body must contain "roles" object.'
      });
      return;
    }

    try {
      defaultRegistry.validateRoleAssignments(body.roles);
      for (const [role, agentId] of Object.entries(body.roles)) {
        await defaultRegistry.setRole(role, agentId);
      }
      return {
        success: true,
        currentRoles: defaultRegistry.getRoles()
      };
    } catch (err) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: err.message
      });
    }
  });
}

module.exports = agentRoutes;
