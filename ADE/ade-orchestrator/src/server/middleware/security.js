/**
 * Local Security Middleware for Fastify API
 * Enforces loopback host/origin validation, CSRF protection, and local session authentication.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let sessionToken = null;

function getOrCreateSessionToken() {
  if (sessionToken) return sessionToken;

  const tokenFilePath = path.resolve(__dirname, '..', '..', '..', 'data', 'session.token');
  try {
    if (fs.existsSync(tokenFilePath)) {
      const saved = fs.readFileSync(tokenFilePath, 'utf8').trim();
      if (saved && saved.length === 64) {
        sessionToken = saved;
        return sessionToken;
      }
    }
  } catch {}

  sessionToken = crypto.randomBytes(32).toString('hex');
  try {
    const dataDir = path.dirname(tokenFilePath);
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(tokenFilePath, sessionToken, { mode: 0o600 });
  } catch {}

  return sessionToken;
}

/**
 * Validates Host and Origin headers to defend against DNS rebinding and cross-site attacks.
 */
function hostOriginGuard(allowedPort) {
  return async function (req, reply) {
    const host = req.headers.host || '';
    const origin = req.headers.origin || '';

    // Loopback host check
    const isLoopbackHost =
      host === `127.0.0.1:${allowedPort}` ||
      host === `localhost:${allowedPort}` ||
      host.startsWith('127.0.0.1') ||
      host.startsWith('localhost');

    if (!isLoopbackHost) {
      reply.code(403).send({
        statusCode: 403,
        error: 'Forbidden',
        message: 'SECURITY VIOLATION: Access rejected. Invalid Host header for local control center.'
      });
      return;
    }

    // Origin check (when present in browser requests)
    if (origin) {
      const allowedOrigins = [
        `http://127.0.0.1:${allowedPort}`,
        `http://localhost:${allowedPort}`,
        `http://127.0.0.1:5173`, // Vite dev server
        `http://localhost:5173`
      ];

      const isAllowedOrigin = allowedOrigins.some((ao) => origin.startsWith(ao));
      if (!isAllowedOrigin) {
        reply.code(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: `SECURITY VIOLATION: Cross-Origin request from "${origin}" is rejected by strict local CORS policy.`
        });
        return;
      }
    }
  };
}

/**
 * CSRF Guard for state-changing endpoints (POST, PUT, DELETE).
 */
function csrfGuard() {
  return async function (req, reply) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return;
    }

    // Allow internal bypass or require custom header / valid CSRF token
    const clientCsrf = req.headers['x-csrf-token'] || req.headers['x-session-token'];
    const customHeader = req.headers['x-requested-with'];
    const token = getOrCreateSessionToken();

    const isValidToken = clientCsrf === token;
    const isValidHeader = customHeader === 'ade-orchestrator';

    if (!isValidToken && !isValidHeader) {
      reply.code(403).send({
        statusCode: 403,
        error: 'Forbidden',
        message: 'SECURITY VIOLATION: CSRF validation failed. Missing valid x-session-token or x-requested-with header.'
      });
    }
  };
}

module.exports = {
  getOrCreateSessionToken,
  hostOriginGuard,
  csrfGuard
};
