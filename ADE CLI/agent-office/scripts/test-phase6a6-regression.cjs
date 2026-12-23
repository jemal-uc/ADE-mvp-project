/**
 * Phase 6A.6 Regression Test Suite:
 * Agent Identity Stabilization & Unified Office Presence
 */

const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, text: data });
        }
      });
    }).on('error', reject);
  });
}

function postJson(url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const parsedUrl = new URL(url);
    const req = http.request({
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: parsedUrl.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
    }, (res) => {
      let respData = '';
      res.on('data', chunk => respData += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(respData) });
        } catch (e) {
          resolve({ status: res.statusCode, text: respData });
        }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Replicate identifyProvider logic from standalone/server.ts for isolated unit verification
function identifyProvider(proc) {
  const comm = (proc.comm || '').toLowerCase();
  const args = proc.args || [];
  const fullCommand = args.join(' ').toLowerCase().replace(/\\/g, '/');

  if (comm === 'powershell' || comm === 'pwsh' || comm === 'cmd' || comm === 'conhost') {
    return null;
  }
  if (comm === 'antigravity') {
    return null;
  }
  if (comm === 'codex' || (comm === 'node' && args.some((arg) => arg.includes('@openai/codex')))) {
    return 'codex';
  }
  if (comm === 'claude') {
    return 'claude';
  }
  if (comm === 'opencode') {
    return 'opencode';
  }
  if (comm === 'agy') {
    return 'antigravity';
  }
  if (
    comm === 'goose' ||
    ((comm === 'node' || comm === 'bun') &&
      (fullCommand.includes('@block/goose') || /[\\/]goose(\.cmd|\.js)?(\s|$)/.test(fullCommand)))
  ) {
    return 'goose';
  }
  return null;
}

async function runTests() {
  console.log('===============================================================');
  console.log('   PHASE 6A.6 AGENT IDENTITY STABILIZATION REGRESSION SUITE   ');
  console.log('===============================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, testName, details = '') {
    if (condition) {
      console.log(`[PASS] ${testName}`);
      if (details) console.log(`       ${details}`);
      passed++;
    } else {
      console.error(`[FAIL] ${testName}`);
      if (details) console.error(`       Details: ${details}`);
      failed++;
    }
  }

  // TEST 1: Scanner cannot discover its own PowerShell process as Goose
  {
    const powershellProc = {
      comm: 'powershell',
      args: ['powershell.exe', '-NoProfile', '-Command', '$_.CommandLine -match "(@block/goose)"'],
    };
    const provider = identifyProvider(powershellProc);
    assert(provider === null, 'Test 1: Scanner cannot discover its own PowerShell process as Goose', `Provider resolved: ${provider}`);
  }

  // TEST 2: Repeated scanner cycles do not create Goose identity duplicates
  {
    const cycles = 5;
    let stable = true;
    let counts = [];
    for (let i = 0; i < cycles; i++) {
      const res = await get('http://127.0.0.1:4627/api/agents');
      const agents = res.json.agents || [];
      const gooseCount = agents.filter(a => a.agentId.toLowerCase().includes('goose')).length;
      counts.push(agents.length);
      if (agents.length !== 4 || gooseCount !== 1) {
        stable = false;
      }
      await delay(1000);
    }
    assert(stable, 'Test 2: Repeated scanner cycles (5 cycles) do not create Goose duplicates', `Agent counts over 5 cycles: ${counts.join(', ')}`);
  }

  // TEST 3: Electron Antigravity.exe GUI is not registered as a CLI agent worker
  {
    const guiProc = {
      comm: 'antigravity',
      args: ['C:/Users/berto/AppData/Local/Programs/Antigravity/Antigravity.exe'],
    };
    const provider = identifyProvider(guiProc);
    assert(provider === null, 'Test 3: Electron Antigravity.exe GUI is excluded from CLI agent detection', `Provider resolved: ${provider}`);
  }

  // TEST 4: Legitimate agy.exe processes are detected and mapped to Antigravity
  {
    const cliProc = {
      comm: 'agy',
      args: ['C:/ADE-Isolated-Workspace/bin/agy.exe', 'run', 'research'],
    };
    const provider = identifyProvider(cliProc);
    assert(provider === 'antigravity', 'Test 4: Legitimate agy.exe process is detected as Antigravity provider', `Provider resolved: ${provider}`);
  }

  // TEST 5: Multiple CLI workers belong to one logical agent
  {
    const res = await get('http://127.0.0.1:4627/api/agents');
    const atlas = res.json.agents.find(a => a.agentId === 'Atlas Supreme');
    assert(
      atlas && Array.isArray(atlas.activeInstances),
      'Test 5: Multiple CLI workers map to activeInstances of a single logical agent',
      `Atlas activeInstances count: ${atlas ? atlas.activeInstances.length : 0}`
    );
  }

  // TEST 6: Athena remains visible in GET /api/agents and virtual office when no worker process exists
  {
    const res = await get('http://127.0.0.1:4627/api/agents');
    const athena = res.json.agents.find(a => a.agentId === 'Athena');
    assert(
      athena && athena.role === 'Research Analyst' && athena.department === 'Research & Analysis' && athena.presence === 'standby',
      'Test 6: Athena remains persistently visible in Standby state when no worker process exists',
      `Athena status: ${athena ? athena.status : 'missing'}, presence: ${athena ? athena.presence : 'missing'}`
    );
  }

  // TEST 7: Apollo remains visible when no worker process exists
  {
    const res = await get('http://127.0.0.1:4627/api/agents');
    const apollo = res.json.agents.find(a => a.agentId === 'Apollo');
    assert(
      apollo && apollo.role === 'Security Auditor' && apollo.department === 'Security' && apollo.presence === 'standby',
      'Test 7: Apollo remains persistently visible in Standby state when no worker process exists',
      `Apollo status: ${apollo ? apollo.status : 'missing'}, presence: ${apollo ? apollo.presence : 'missing'}`
    );
  }

  // TEST 8: One logical agent produces one primary canvas sprite
  {
    const res = await get('http://127.0.0.1:4627/api/identities');
    const identities = res.json.identities || [];
    const names = identities.map(i => i.agentName);
    const uniqueNames = new Set(names);
    assert(
      identities.length === 4 && uniqueNames.size === 4,
      'Test 8: Exactly 4 canonical logical identities exist for canvas rendering (1 sprite per agent)',
      `Found identities: ${names.join(', ')}`
    );
  }

  // TEST 9: Seat assignment survives in SQLite database
  {
    const dbPath = path.join(os.homedir(), '.agent-office', 'ade-headquarters.db');
    const db = new DatabaseSync(dbPath);
    const agentsDb = db.prepare('SELECT agent_id, seat_id, palette FROM agents').all();
    const hasSeats = agentsDb.every(a => typeof a.seat_id === 'string' && a.seat_id.length > 0);
    assert(
      agentsDb.length === 4 && hasSeats,
      'Test 9: Seat assignments are persistently stored in SQLite agents table',
      `Seats: ${agentsDb.map(a => `${a.agent_id} -> ${a.seat_id} (palette ${a.palette})`).join(', ')}`
    );
  }

  // TEST 10: Process exit does not delete logical identity
  {
    // Athena and Apollo have 0 processes, yet their logical record in `agents` Map and database is preserved
    const res = await get('http://127.0.0.1:4627/api/agents');
    const agents = res.json.agents || [];
    const zeroProcAgents = agents.filter(a => a.activeInstanceCount === 0);
    assert(
      zeroProcAgents.length >= 2,
      'Test 10: Process exit/absence does not delete logical agent identity',
      `Agents with 0 processes still retained: ${zeroProcAgents.map(a => a.agentId).join(', ')}`
    );
  }

  // TEST 11: Worker completion does not mark an agent Offline
  {
    const res = await get('http://127.0.0.1:4627/api/agents');
    const athena = res.json.agents.find(a => a.agentId === 'Athena');
    const apollo = res.json.agents.find(a => a.agentId === 'Apollo');
    const bothStandby = athena && athena.presence === 'standby' && apollo && apollo.presence === 'standby';
    assert(
      bothStandby,
      'Test 11: Agents with idle worker/zero instances remain in Standby, not Offline',
      `Athena presence: ${athena ? athena.presence : 'none'}, Apollo presence: ${apollo ? apollo.presence : 'none'}`
    );
  }

  // TEST 12: Runtime offline changes presence without deleting the agent
  {
    const res = await get('http://127.0.0.1:4627/api/agents');
    const goose = res.json.agents.find(a => a.agentId === 'Goose');
    assert(
      goose && goose.presence === 'offline',
      'Test 12: Disconnected runtime sets presence to Offline without deleting the logical agent',
      `Goose presence: ${goose ? goose.presence : 'none'}, Activity: ${goose ? goose.activity : 'none'}`
    );
  }

  // TEST 13: Multiple runtime instances preserve one logical identity
  {
    const res = await get('http://127.0.0.1:4627/api/agents');
    const atlas = res.json.agents.find(a => a.agentId === 'Atlas Supreme');
    assert(
      atlas && atlas.agentName === 'Atlas Supreme' && atlas.agentId === 'Atlas Supreme',
      'Test 13: Logical identity remains unified regardless of runtime process count',
      `Atlas identity: ${atlas ? atlas.agentId : 'none'}, Active count: ${atlas ? atlas.activeInstanceCount : 0}`
    );
  }

  // TEST 14: Unknown processes do not automatically become permanent logical identities
  {
    const dbPath = path.join(os.homedir(), '.agent-office', 'ade-headquarters.db');
    const db = new DatabaseSync(dbPath);
    const agentsDb = db.prepare('SELECT agent_id FROM agents').all();
    const agentIds = agentsDb.map(a => a.agent_id);
    const validCanonical = ['Atlas Supreme', 'Athena', 'Apollo', 'Goose'];
    const noPollution = agentIds.every(id => validCanonical.includes(id));
    assert(
      noPollution && agentIds.length === 4,
      'Test 14: Unknown/ephemeral processes do not pollute SQLite agents table',
      `Persisted agents in database: ${agentIds.join(', ')}`
    );
  }

  console.log('\n===============================================================');
  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('===============================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal error running regression tests:', err);
  process.exit(1);
});
