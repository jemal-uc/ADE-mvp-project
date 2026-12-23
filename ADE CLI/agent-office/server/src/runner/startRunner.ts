/**
 * Runner CLI Entrypoint
 *
 * Starts an isolated Agent Runner daemon and connects to Agent Office.
 */

import * as crypto from 'node:crypto';

import { AgentRunnerDaemon } from './agentRunner.js';

function parseArgs(): {
  profileId: string;
  label: string;
  port: number;
  token: string;
  serverUrl: string;
  autoRegister: boolean;
  executable?: string;
  workspacePaths: string[];
} {
  const args = process.argv.slice(2);
  let profileId = 'profile-research-isolated';
  let label = 'Secondary Isolated Runner (Research)';
  let port = 4630;
  let token = process.env.ADE_RUNNER_AUTH_TOKEN || '';
  let serverUrl = 'http://127.0.0.1:4627';
  let autoRegister = true;
  let executable: string | undefined = undefined;
  const workspacePaths: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--profile' && args[i + 1]) profileId = args[++i];
    else if (a === '--label' && args[i + 1]) label = args[++i];
    else if (a === '--port' && args[i + 1]) port = parseInt(args[++i], 10);
    else if (a === '--token' && args[i + 1]) token = args[++i];
    else if (a === '--server' && args[i + 1]) serverUrl = args[++i];
    else if (a === '--executable' && args[i + 1]) executable = args[++i];
    else if (a === '--workspace' && args[i + 1]) workspacePaths.push(args[++i]);
    else if (a === '--no-register') autoRegister = false;
  }

  if (!token) {
    token = `token-${crypto.randomBytes(16).toString('hex')}`;
  }

  return { profileId, label, port, token, serverUrl, autoRegister, executable, workspacePaths };
}

async function main(): Promise<void> {
  const config = parseArgs();
  console.log('='.repeat(70));
  console.log(' ADE AGENT RUNNER DAEMON (Phase 6A: Isolated Context)');
  console.log('='.repeat(70));
  console.log(`Profile ID:       ${config.profileId}`);
  console.log(`Display Label:    ${config.label}`);
  console.log(`Port:             ${config.port}`);
  console.log(`Auth Token:       ${config.token.slice(0, 8)}... (redacted)`);
  console.log(`Agent Office:     ${config.serverUrl}`);
  console.log('='.repeat(70));

  const runner = new AgentRunnerDaemon({
    runtimeProfileId: config.profileId,
    displayLabel: config.label,
    port: config.port,
    authToken: config.token,
    agentOfficeUrl: config.serverUrl,
    executablePath: config.executable,
    allowedWorkspacePaths: config.workspacePaths.length > 0 ? config.workspacePaths : undefined,
  });

  await runner.start();
  runner.verifyContext();

  if (config.autoRegister) {
    console.log('[AgentRunner] Registering with Agent Office...');
    const registered = await runner.registerWithAgentOffice();
    if (registered) {
      console.log('[AgentRunner] Registration successful. Starting heartbeat...');
      runner.startHeartbeat();
    } else {
      console.warn('[AgentRunner] Warning: Could not register with Agent Office immediately (server may be offline).');
    }
  }

  process.on('SIGINT', async () => {
    console.log('\n[AgentRunner] Shutting down runner daemon...');
    await runner.stop();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await runner.stop();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('[AgentRunner] Fatal error:', err);
  process.exit(1);
});
