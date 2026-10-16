/**
 * Dynamic Agent Registry Routes
 */

const { defaultRegistry } = require('../../registry');

async function agentRoutes(fastify, options) {
  fastify.get('/api/agents', async (req, reply) => {
    const agents = await defaultRegistry.listAgents();
    const currentRoles = defaultRegistry.getRoles();
    return {
      agents,
      currentRoles,
      supportedRoles: ['orchestrator', 'analyst', 'implementer', 'reviewer']
    };
  });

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
