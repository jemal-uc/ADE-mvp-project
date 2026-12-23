/**
 * Application Settings Routes
 */

const {
  ALLOWED_SANDBOX_ROOT,
  CODEX_EXE,
  AGY_EXE,
  DEFAULT_PLANNING_TIMEOUT_MS,
  DEFAULT_WORKER_TIMEOUT_MS,
  DEFAULT_REVIEW_TIMEOUT_MS,
  VERSION
} = require('../../config');
const { getSetting, setSetting } = require('../../db');

async function settingsRoutes(fastify, options) {
  fastify.get('/api/settings', async (req, reply) => {
    return {
      version: VERSION,
      sandboxRoot: ALLOWED_SANDBOX_ROOT,
      codexPath: CODEX_EXE,
      antigravityPath: AGY_EXE,
      planningTimeoutMs: getSetting('planningTimeoutMs', DEFAULT_PLANNING_TIMEOUT_MS),
      workerTimeoutMs: getSetting('workerTimeoutMs', DEFAULT_WORKER_TIMEOUT_MS),
      reviewTimeoutMs: getSetting('reviewTimeoutMs', DEFAULT_REVIEW_TIMEOUT_MS),
      testTimeoutMs: getSetting('testTimeoutMs', 120000),
      autoRunTests: getSetting('autoRunTests', true)
    };
  });

  fastify.post('/api/settings', async (req, reply) => {
    const body = req.body || {};

    const allowedKeys = [
      'planningTimeoutMs',
      'workerTimeoutMs',
      'reviewTimeoutMs',
      'testTimeoutMs',
      'autoRunTests'
    ];

    for (const key of allowedKeys) {
      if (key in body) {
        setSetting(key, body[key]);
      }
    }

    return {
      success: true,
      settings: {
        version: VERSION,
        sandboxRoot: ALLOWED_SANDBOX_ROOT,
        codexPath: CODEX_EXE,
        antigravityPath: AGY_EXE,
        planningTimeoutMs: getSetting('planningTimeoutMs', DEFAULT_PLANNING_TIMEOUT_MS),
        workerTimeoutMs: getSetting('workerTimeoutMs', DEFAULT_WORKER_TIMEOUT_MS),
        reviewTimeoutMs: getSetting('reviewTimeoutMs', DEFAULT_REVIEW_TIMEOUT_MS),
        testTimeoutMs: getSetting('testTimeoutMs', 120000),
        autoRunTests: getSetting('autoRunTests', true)
      }
    };
  });
}

module.exports = settingsRoutes;
