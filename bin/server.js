#!/usr/bin/env node

/**
 * ADE Orchestrator Web Server Launcher
 * Launches Fastify server bound strictly to loopback interface (127.0.0.1).
 */

const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');

async function main() {
  const args = process.argv.slice(2);
  let port = 3000;
  let openBrowser = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' || args[i] === '-p') {
      port = parseInt(args[++i], 10) || 3000;
    } else if (args[i] === '--open') {
      openBrowser = true;
    }
  }

  // Enforce loopback binding: 127.0.0.1
  const host = '127.0.0.1';
  const sessionToken = getOrCreateSessionToken();

  try {
    const app = await buildApp({ port, logger: false });

    await app.listen({ port, host });

    const serverUrl = `http://${host}:${port}`;
    console.log('='.repeat(65));
    console.log(' ADE Multi-Agent Orchestrator Control Center');
    console.log('='.repeat(65));
    console.log(` Web Server:      ${serverUrl}`);
    console.log(` Bound Host:      ${host} (Strict Loopback Only)`);
    console.log(` Port:            ${port}`);
    console.log(` Session Token:   ${sessionToken.substring(0, 8)}... (saved to data/session.token)`);
    console.log(` API Health:      ${serverUrl}/api/health`);
    console.log('='.repeat(65));
    console.log(' Press Ctrl+C to stop server.\n');

    if (openBrowser) {
      try {
        const { exec } = require('child_process');
        if (process.platform === 'win32') {
          exec(`start ${serverUrl}`);
        } else if (process.platform === 'darwin') {
          exec(`open ${serverUrl}`);
        } else {
          exec(`xdg-open ${serverUrl}`);
        }
      } catch {}
    }

    const shutdown = async (signal) => {
      console.log(`\nReceived ${signal}. Shutting down ADE Orchestrator server...`);
      try {
        await app.close();
        console.log('Server stopped cleanly.');
        process.exit(0);
      } catch (err) {
        console.error('Error during shutdown:', err);
        process.exit(1);
      }
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { main };
