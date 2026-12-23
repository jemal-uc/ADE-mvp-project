#!/usr/bin/env node

/**
 * ADE Orchestrator Web Server Launcher
 * Launches Fastify server bound strictly to loopback interface (127.0.0.1).
 */

const http = require('http');
const { execSync } = require('child_process');
const { buildApp } = require('../src/server/app');
const { getOrCreateSessionToken } = require('../src/server/middleware/security');
const { VERSION, BUILD_ID, COMMIT_ID } = require('../src/config');

function queryHealth(host, port) {
  return new Promise((resolve) => {
    const req = http.get(`http://${host}:${port}/api/health`, { timeout: 1200 }, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ ok: res.statusCode === 200, data: JSON.parse(body) });
        } catch {
          resolve({ ok: false, raw: body });
        }
      });
    });
    req.on('error', () => resolve({ ok: false }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
  });
}

function findProcessUsingPort(port) {
  try {
    if (process.platform === 'win32') {
      const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      for (const line of out.split(/\r?\n/)) {
        if (line.includes(`:${port}`) && line.includes('LISTENING')) {
          const parts = line.trim().split(/\s+/);
          const pid = parseInt(parts[parts.length - 1], 10);
          if (pid && !isNaN(pid)) return pid;
        }
      }
    } else {
      const out = execSync(`lsof -ti :${port}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const pid = parseInt(out.trim(), 10);
      if (pid && !isNaN(pid)) return pid;
    }
  } catch {}
  return null;
}

function isAdeServerProcess(pid) {
  if (!pid) return false;
  try {
    if (process.platform === 'win32') {
      const out = execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \\"ProcessId = ${pid}\\").CommandLine"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const lower = out.toLowerCase();
      return lower.includes('ade-orchestrator') || lower.includes('server.js');
    } else {
      const out = execSync(`ps -p ${pid} -o command=`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const lower = out.toLowerCase();
      return lower.includes('ade-orchestrator') || lower.includes('server.js');
    }
  } catch {}
  return false;
}

async function main() {
  const args = process.argv.slice(2);
  let port = 3000;
  let openBrowser = false;
  let restart = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port' || args[i] === '-p') {
      port = parseInt(args[++i], 10) || 3000;
    } else if (args[i] === '--open') {
      openBrowser = true;
    } else if (args[i] === '--restart' || args[i] === '-r') {
      restart = true;
    }
  }

  // Enforce loopback binding: 127.0.0.1
  const host = '127.0.0.1';

  // Check if port is already in use
  const healthCheck = await queryHealth(host, port);
  if (healthCheck.ok && healthCheck.data && healthCheck.data.service === 'ade-orchestrator') {
    const existingPid = healthCheck.data.pid || findProcessUsingPort(port);
    const existingBuild = healthCheck.data.buildId || 'legacy';

    if (restart) {
      if (existingPid && isAdeServerProcess(existingPid)) {
        console.log(`[RESTART] Stopping stale ADE Orchestrator server (PID ${existingPid}, Build ${existingBuild})...`);
        try {
          if (process.platform === 'win32') {
            execSync(`taskkill /pid ${existingPid} /F`, { stdio: 'ignore' });
          } else {
            process.kill(existingPid, 'SIGKILL');
          }
          // Brief pause to allow OS socket cleanup
          await new Promise(r => setTimeout(r, 600));
          console.log(`[RESTART] Stale server stopped. Proceeding with fresh startup.`);
        } catch (err) {
          console.error(`Failed to terminate stale server: ${err.message}`);
          process.exit(1);
        }
      } else {
        console.error(`ERROR: Conflicting process PID ${existingPid} on port ${port} could not be confirmed as ADE Orchestrator. Will NOT terminate unrelated processes.`);
        process.exit(1);
      }
    } else {
      console.error('\n' + '='.repeat(68));
      console.error(' [ADE SERVER STARTUP CONFLICT]');
      console.error('='.repeat(68));
      console.error(` Port ${port} is already active with an existing ADE Orchestrator instance.`);
      console.error(`   Running PID:      ${existingPid || 'Unknown'}`);
      console.error(`   Running Build:    ${existingBuild}`);
      console.error(`   Current Code:     ${BUILD_ID} (${COMMIT_ID})`);
      console.error(`   Uptime:           ${healthCheck.data.uptimeSeconds || 0} seconds`);
      console.error('\n To safely stop the stale server and restart with the current build:');
      console.error(`   node bin/server.js --port ${port} --restart\n`);
      console.error('='.repeat(68) + '\n');
      process.exit(1);
    }
  }

  const sessionToken = getOrCreateSessionToken();

  try {
    const app = await buildApp({ port, logger: false });

    await app.listen({ port, host });

    const serverUrl = `http://${host}:${port}`;
    console.log('='.repeat(65));
    console.log(' ADE Multi-Agent Orchestrator Control Center');
    console.log('='.repeat(65));
    console.log(` Web Server:      ${serverUrl}`);
    console.log(` Build Version:   ${BUILD_ID} (commit: ${COMMIT_ID})`);
    console.log(` Process PID:     ${process.pid}`);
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
