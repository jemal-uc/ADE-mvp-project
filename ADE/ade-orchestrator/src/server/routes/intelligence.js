/**
 * Project Intelligence & Environment Capability API Routes (Phase 10.6 - 10.8)
 */

const { detectHostCapabilities } = require('../../project-intelligence/environment');
const { listProfiles, getProfile } = require('../../project-intelligence/profiles');
const { detectProjectIntelligence } = require('../../project-intelligence/detector');
const { validateWorkspace } = require('../../security');

async function intelligenceRoutes(fastify, options) {
  /**
   * GET /api/environment/capabilities
   * Returns host machine capability matrix (Windows 11 toolchain inventory).
   */
  fastify.get('/api/environment/capabilities', async (req, reply) => {
    const forceRefresh = req.query?.refresh === 'true' || req.query?.refresh === '1';
    const capabilities = detectHostCapabilities(forceRefresh);
    reply.send({
      success: true,
      data: capabilities
    });
  });

  /**
   * GET /api/profiles
   * Returns all 15 registered project profiles across Web, Desktop, Mobile, and Backend.
   */
  fastify.get('/api/profiles', async (req, reply) => {
    const profiles = listProfiles();
    reply.send({
      success: true,
      total: profiles.length,
      data: profiles
    });
  });

  /**
   * GET /api/profiles/:id
   * Retrieves single profile specification.
   */
  fastify.get('/api/profiles/:id', async (req, reply) => {
    const profile = getProfile(req.params.id);
    reply.send({
      success: true,
      data: profile
    });
  });

  /**
   * POST /api/project-intelligence/detect
   * Analyzes a workspace to identify its profile, framework, and toolchain compatibility.
   */
  fastify.post('/api/project-intelligence/detect', async (req, reply) => {
    const body = req.body || {};
    const workspacePath = body.workspace;

    if (!workspacePath || typeof workspacePath !== 'string' || !workspacePath.trim()) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "workspace" is required.'
      });
      return;
    }

    try {
      const validated = validateWorkspace(workspacePath);
      const intelligence = detectProjectIntelligence(validated);
      reply.send({
        success: true,
        data: intelligence
      });
    } catch (err) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `Failed to detect project intelligence: ${err.message}`
      });
    }
  });
}

module.exports = intelligenceRoutes;
