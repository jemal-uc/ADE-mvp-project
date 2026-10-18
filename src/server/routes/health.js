/**
 * Health & Session Authentication Routes
 */

const { getOrCreateSessionToken } = require('../middleware/security');
const { VERSION, BUILD_ID, COMMIT_ID, SERVER_START_TIME, resolveGitCommit } = require('../../config');
const { getDb } = require('../../db');

async function healthRoutes(fastify, options) {
  fastify.get('/api/health', async (req, reply) => {
    let dbStatus = 'disconnected';
    try {
      const db = getDb();
      const check = db.prepare('SELECT 1 as ok').get();
      if (check && check.ok === 1) dbStatus = 'connected';
    } catch {
      dbStatus = 'error';
    }

    const currentCommit = resolveGitCommit();
    const currentBuildId = `10.11.2-${currentCommit}`;

    return {
      status: 'ok',
      service: 'ade-orchestrator',
      version: VERSION,
      buildId: currentBuildId,
      commitId: currentCommit,
      serverStartTime: SERVER_START_TIME,
      pid: process.pid,
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      database: dbStatus,
      features: [
        'collaboration-room',
        'analyst-verification-gate',
        'qa-revision-loop',
        'human-review-handoff',
        'pause-revisions',
        'inter-agent-events-v1.1'
      ],
      timestamp: new Date().toISOString()
    };
  });

  fastify.get('/api/auth/session', async (req, reply) => {
    const token = getOrCreateSessionToken();
    return {
      token,
      csrfHeader: 'x-session-token',
      customHeader: 'x-requested-with'
    };
  });
}

module.exports = healthRoutes;
