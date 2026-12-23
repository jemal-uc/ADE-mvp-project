/**
 * ADE Orchestrator Fastify Web Application
 * Configures CORS, security middleware, rate limiting, REST API routes, and static dashboard assets.
 */

const fs = require('fs');
const path = require('path');
const Fastify = require('fastify');
const fastifyCors = require('@fastify/cors');
const fastifyRateLimit = require('@fastify/rate-limit');
const fastifyStatic = require('@fastify/static');

const { hostOriginGuard, csrfGuard } = require('./middleware/security');
const { recoverInterruptedTasks } = require('../db');

const healthRoutes = require('./routes/health');
const agentRoutes = require('./routes/agents');
const providerRoutes = require('./routes/providers');
const workspaceRoutes = require('./routes/workspaces');
const taskRoutes = require('./routes/tasks');
const settingsRoutes = require('./routes/settings');
const intelligenceRoutes = require('./routes/intelligence');
const conversationRoutes = require('./routes/conversation');

async function buildApp(options = {}) {
  const port = options.port || 3000;
  const isDev = process.env.NODE_ENV === 'development';

  const app = Fastify({
    logger: options.logger || false,
    trustProxy: false
  });

  // Run interrupted tasks recovery on database startup
  try {
    const recovered = recoverInterruptedTasks();
    if (recovered > 0) {
      app.log.warn(`Recovered ${recovered} interrupted tasks from previous run.`);
    }
  } catch (err) {
    app.log.error(`Database startup recovery failed: ${err.message}`);
  }

  // 1. Security Middlewares (Host/Origin guard runs first on all requests)
  app.addHook('onRequest', hostOriginGuard(port));
  app.addHook('preValidation', csrfGuard());

  // 2. Rate Limiting (1000 req/min per IP to prevent runaway UI polling while remaining highly responsive)
  await app.register(fastifyRateLimit, {
    max: 1000,
    timeWindow: '1 minute'
  });

  // 3. Local CORS Configuration
  await app.register(fastifyCors, {
    origin: (origin, cb) => {
      // Allow requests with no origin (e.g. CLI or curl) or local origins
      if (!origin) return cb(null, true);
      const allowed = [
        `http://127.0.0.1:${port}`,
        `http://localhost:${port}`,
        `http://127.0.0.1:5173`,
        `http://localhost:5173`
      ];
      if (allowed.some((a) => origin.startsWith(a))) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-session-token', 'x-csrf-token', 'x-requested-with']
  });

  // 4. API Routes
  await app.register(healthRoutes);
  await app.register(agentRoutes);
  await app.register(providerRoutes);
  await app.register(workspaceRoutes);
  await app.register(taskRoutes);
  await app.register(settingsRoutes);
  await app.register(intelligenceRoutes);
  await app.register(conversationRoutes);

  // 5. Static Web UI Assets (if compiled dashboard exists)
  const webDistPath = path.resolve(__dirname, '..', '..', 'web', 'dist');
  if (fs.existsSync(webDistPath)) {
    await app.register(fastifyStatic, {
      root: webDistPath,
      prefix: '/'
    });

    // SPA fallback: any non-API route returns index.html
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        reply.code(404).send({
          statusCode: 404,
          error: 'Not Found',
          message: `Endpoint ${req.method} ${req.url} does not exist.`
        });
      } else {
        reply.sendFile('index.html');
      }
    });
  } else {
    // If web UI is not yet built, serve a minimal bootstrap HTML page
    app.get('/', async (req, reply) => {
      reply.type('text/html').send(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>ADE Orchestrator Control Center</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; padding: 2rem; max-width: 800px; margin: 0 auto; line-height: 1.6; }
            h1 { color: #38bdf8; }
            .card { background: #1e293b; padding: 1.5rem; border-radius: 8px; border: 1px solid #334155; margin-top: 1.5rem; }
            code { background: #020617; padding: 0.2rem 0.4rem; border-radius: 4px; color: #38bdf8; font-family: monospace; }
            .badge { display: inline-block; padding: 0.25rem 0.5rem; background: #0284c7; color: white; border-radius: 4px; font-size: 0.85rem; }
          </style>
        </head>
        <body>
          <h1>ADE Orchestrator Control Center <span class="badge">v1.0.0</span></h1>
          <p>Local-First Multi-Agent Orchestration Server is active on <code>127.0.0.1:${port}</code>.</p>
          <div class="card">
            <h3>API Endpoints Active:</h3>
            <ul>
              <li><code>GET /api/health</code> - Service and database status</li>
              <li><code>GET /api/agents</code> - Dynamic agent registry & current roles</li>
              <li><code>GET /api/workspaces</code> - Sandbox workspace discovery</li>
              <li><code>GET /api/tasks</code> - Task execution history</li>
              <li><code>POST /api/tasks</code> - Submit orchestration task</li>
              <li><code>GET /api/settings</code> - Engine configuration</li>
            </ul>
          </div>
        </body>
        </html>
      `);
    });
  }

  return app;
}

module.exports = { buildApp };
