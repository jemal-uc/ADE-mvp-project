#!/usr/bin/env node

/**
 * ADE CLI Orchestrator & Agent Identity Controller
 *
 * Provides CLI commands to launch, register, inspect, and manage identifiable
 * AI team members with stable identities, multi-account profile labels,
 * and department classifications integrated with Agent Office.
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { defaultClient } = require('./agent-registry-client.js');

const VERSION = '2.0.0';

function printHelp() {
  console.log(`
================================================================
  ADE HEADQUARTERS CLI — AGENT IDENTITY & ORCHESTRATION v${VERSION}
================================================================

USAGE:
  node ade-cli.js <command> [options]

COMMANDS:
  launch          Spawn a new agent CLI process with stable identity & department
  register        Register an already-running OS process as an identified agent
  list            List all registered agents and their active status
  update          Update an agent's display name, role, department, or profile label
  deregister      Remove an agent from active registration
  orchestrate     Execute cross-provider multi-agent orchestration pipeline
  task            Manage tasks (create, list, show, dispatch, cancel, subtask)
  approval        Manage approvals (list, decide)

OPTIONS for 'launch':
  --name, -n <string>          Display name (e.g. "Atlas", "Athena", "Apollo")
  --role, -r <string>          Team role (e.g. "Implementation Worker", "Lead Architect")
  --department, -d <string>    Department (e.g. "Software Engineering", "Security")
  --profile, -p <string>       Display profile label (e.g. "Account A", "Work", "Personal")
  --workspace, -w <path>       Workspace path (defaults to current directory)
  --runtime <string>           Runtime provider: antigravity | codex | goose | claude (default: antigravity)
  --detached                   Run agent detached in background
  --prompt <string>            Optional initial prompt to execute non-interactively

OPTIONS for 'register':
  --pid <number>               (Required) Process ID of running agent
  --name, -n <string>          Display name
  --role, -r <string>          Team role
  --department, -d <string>    Department
  --profile, -p <string>       Display profile label
  --runtime <string>           Runtime provider (default: antigravity)

OPTIONS for 'list':
  --active                     Show only currently running agents
  --json                       Output result in JSON format

OPTIONS for 'update':
  --instance-id <string>       (Required) Instance ID of the agent
  --name <string>              New display name
  --role <string>              New role
  --department <string>        New department
  --profile <string>           New profile label

OPTIONS for 'orchestrate':
  --task, -t <string>          Task prompt to orchestrate
  --workspace, -w <path>       Target workspace
  --test-cmd <string>          Verification test command (e.g. "npm test")

OPTIONS for 'task':
  subcommands: create | list | show | dispatch | cancel | subtask
  --title <string>             Task title
  --prompt, --desc <string>    Task description / objective
  --department, -d <string>    Required department
  --role, -r <string>          Required role
  --priority <string>          low | normal | high | critical (default: normal)
  --assign <instanceId>        Explicitly assigned agent instance ID
  --approval                   Require administrative approval before execution
  --id <taskId>                Target task ID for show/dispatch/cancel
  --parent <taskId>            Parent task ID for subtasks

OPTIONS for 'approval':
  subcommands: list | decide
  --id <approvalId>            Target approval ID
  --decision <string>          approve | reject | defer
  --reason <string>            Reason for administrative decision
`);
}

function parseArgs(args) {
  const result = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (key.includes('=')) {
        const [k, v] = key.split('=');
        result[k] = v;
      } else if (i + 1 < args.length && !args[i + 1].startsWith('-')) {
        result[key] = args[++i];
      } else {
        result[key] = true;
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const flag = arg.slice(1);
      const map = {
        n: 'name',
        r: 'role',
        d: 'department',
        p: 'profile',
        w: 'workspace',
        t: 'task',
        h: 'help',
      };
      const key = map[flag] || flag;
      if (i + 1 < args.length && !args[i + 1].startsWith('-')) {
        result[key] = args[++i];
      } else {
        result[key] = true;
      }
    } else {
      result._.push(arg);
    }
  }
  return result;
}

async function commandLaunch(opts) {
  const runtime = (opts.runtime || 'antigravity').toLowerCase();
  const agentName = opts.name || (runtime === 'antigravity' ? 'Atlas' : runtime === 'codex' ? 'Athena' : 'Agent');
  const role = opts.role || (runtime === 'antigravity' ? 'Implementation Worker' : runtime === 'codex' ? 'Lead Architect' : 'Autonomous Agent');
  const department = opts.department || (runtime === 'codex' ? 'Executive / Orchestration' : 'Software Engineering');
  const profileLabel = opts.profile || 'Account A';
  const workspacePath = path.resolve(opts.workspace || process.cwd());
  const instanceId = opts['instance-id'] || `ade-${runtime}-${Date.now().toString(36)}`;

  // Resolve binary path
  let exe = 'agy';
  if (runtime === 'antigravity') {
    const localAgy = 'C:\\Users\\berto\\AppData\\Local\\agy\\bin\\agy.exe';
    exe = fs.existsSync(localAgy) ? localAgy : 'agy';
  } else if (runtime === 'codex') {
    exe = 'codex';
  } else if (runtime === 'goose') {
    exe = 'goose';
  }

  const cliArgs = [];
  if (opts.prompt) {
    cliArgs.push('--dangerously-skip-permissions', '-p', opts.prompt);
  }

  console.log(`[ADE CLI] Launching agent "${agentName}" (${runtime})...`);
  console.log(`  Role:        ${role}`);
  console.log(`  Department:  ${department}`);
  console.log(`  Profile:     ${profileLabel}`);
  console.log(`  Workspace:   ${workspacePath}`);
  console.log(`  Instance ID: ${instanceId}`);

  const childEnv = {
    ...process.env,
    AGY_PROFILE_LABEL: profileLabel,
    ADE_PROFILE_LABEL: profileLabel,
    ADE_AGENT_NAME: agentName,
    ADE_ROLE: role,
    ADE_DEPARTMENT: department,
    ADE_INSTANCE_ID: instanceId,
  };

  const child = spawn(exe, cliArgs, {
    cwd: workspacePath,
    stdio: opts.detached ? 'ignore' : 'inherit',
    detached: Boolean(opts.detached),
    env: childEnv,
    shell: process.platform === 'win32' && !fs.existsSync(exe),
  });

  if (!child.pid) {
    console.error(`[ADE CLI] Failed to spawn ${exe}`);
    process.exit(1);
  }

  console.log(`[ADE CLI] Process spawned with PID: ${child.pid}`);

  // Register with Agent Office
  try {
    const registered = await defaultClient.registerAgent({
      instanceId,
      agentName,
      runtime,
      processId: child.pid,
      role,
      department,
      profileLabel,
      workspacePath,
      projectName: path.basename(workspacePath),
      source: 'ade-cli',
    });
    console.log(`[ADE CLI] Agent successfully registered with Agent Office.`);
    console.log(`  Dashboard: http://localhost:4627`);
  } catch (err) {
    console.warn(`[ADE CLI] Warning: registration failed (${err.message}). Fallback recorded.`);
  }

  if (opts.detached) {
    child.unref();
    console.log(`[ADE CLI] Agent running detached in background.`);
    process.exit(0);
  }

  // Foreground heartbeat loop
  const heartbeatTimer = setInterval(() => {
    if (child.pid) {
      defaultClient.sendHeartbeat(instanceId, child.pid).catch(() => {});
    }
  }, 5000);

  child.on('exit', (code) => {
    clearInterval(heartbeatTimer);
    console.log(`[ADE CLI] Agent process exited with code ${code}.`);
    defaultClient.deregisterAgent(instanceId).catch(() => {});
    process.exit(code || 0);
  });
}

async function commandRegister(opts) {
  const pid = Number(opts.pid);
  if (!pid || pid <= 0) {
    console.error('ERROR: --pid <number> is required.');
    process.exit(1);
  }

  const runtime = (opts.runtime || 'antigravity').toLowerCase();
  const agentName = opts.name || `Agent (${pid})`;
  const role = opts.role || 'Implementation Worker';
  const department = opts.department || 'Software Engineering';
  const profileLabel = opts.profile || 'Account A';
  const workspacePath = opts.workspace ? path.resolve(opts.workspace) : process.cwd();
  const instanceId = opts['instance-id'] || `ade-${runtime}-${pid}-${Date.now().toString(36)}`;

  console.log(`[ADE CLI] Registering PID ${pid} as agent "${agentName}"...`);
  const registered = await defaultClient.registerAgent({
    instanceId,
    agentName,
    runtime,
    processId: pid,
    role,
    department,
    profileLabel,
    workspacePath,
    projectName: path.basename(workspacePath),
    source: 'manual',
  });

  console.log(`[ADE CLI] Successfully registered agent:`);
  console.log(JSON.stringify(registered, null, 2));
}

async function commandList(opts) {
  const activeOnly = Boolean(opts.active);
  const identities = await defaultClient.listAgents(activeOnly);

  if (opts.json) {
    console.log(JSON.stringify(identities, null, 2));
    return;
  }

  console.log(`\n=== ADE HEADQUARTERS: REGISTERED AGENTS (${identities.length}) ===\n`);
  if (identities.length === 0) {
    console.log('No agents currently registered.');
    return;
  }

  const pad = (str, len) => String(str || '').padEnd(len).slice(0, len);

  console.log(
    `${pad('NAME', 18)} ${pad('RUNTIME', 13)} ${pad('PID', 8)} ${pad('PROFILE', 14)} ${pad('DEPARTMENT', 24)} ${pad('ROLE', 22)} ${pad('INSTANCE ID', 24)}`
  );
  console.log('-'.repeat(128));

  for (const a of identities) {
    const pidStr = a.processId > 0 ? String(a.processId) : 'offline';
    console.log(
      `${pad(a.agentName, 18)} ${pad(a.runtime, 13)} ${pad(pidStr, 8)} ${pad(a.profileLabel || '-', 14)} ${pad(a.department, 24)} ${pad(a.role, 22)} ${pad(a.instanceId, 24)}`
    );
  }
  console.log('');
}

async function commandUpdate(opts) {
  const instanceId = opts['instance-id'];
  if (!instanceId) {
    console.error('ERROR: --instance-id <string> is required.');
    process.exit(1);
  }

  const updates = {};
  if (opts.name) updates.agentName = opts.name;
  if (opts.role) updates.role = opts.role;
  if (opts.department) updates.department = opts.department;
  if (opts.profile !== undefined) updates.profileLabel = opts.profile;

  const result = await defaultClient.updateAgent(instanceId, updates);
  if (!result) {
    console.error(`[ADE CLI] Agent with instance ID "${instanceId}" not found.`);
    process.exit(1);
  }

  console.log(`[ADE CLI] Successfully updated agent "${instanceId}":`);
  console.log(JSON.stringify(result, null, 2));
}

async function commandDeregister(opts) {
  const instanceId = opts['instance-id'];
  if (!instanceId) {
    console.error('ERROR: --instance-id <string> is required.');
    process.exit(1);
  }

  const deleteRecord = Boolean(opts.delete);
  const success = await defaultClient.deregisterAgent(instanceId, deleteRecord);
  console.log(`[ADE CLI] Deregister "${instanceId}": ${success ? 'OK' : 'NOT FOUND'}`);
}

async function commandOrchestrate(opts) {
  const task = opts.task;
  if (!task) {
    console.error('ERROR: --task <string> is required.');
    process.exit(1);
  }

  const orchestratorPath = path.resolve(__dirname, '..', 'ADE', 'ade-orchestrator', 'src', 'orchestrator.js');
  if (!fs.existsSync(orchestratorPath)) {
    console.error(`ERROR: ADE orchestrator not found at: ${orchestratorPath}`);
    process.exit(1);
  }

  const { orchestrate } = require(orchestratorPath);
  const workspace = opts.workspace || path.resolve(__dirname, '..', 'ADE', 'sandbox', 'handoff-test');

  console.log(`[ADE CLI] Initiating orchestration task: "${task}"`);
  console.log(`  Workspace: ${workspace}`);

  const result = await orchestrate({
    task,
    workspace,
    testCmd: opts['test-cmd'],
    onProgress: (p) => console.log(`  [Progress] ${JSON.stringify(p)}`),
  });

  console.log(`[ADE CLI] Orchestration result: ${result.status} (success: ${result.success})`);
}

async function commandTask(opts) {
  const sub = opts._[1] || 'list';
  if (sub === 'create') {
    const title = opts.title || opts._[2];
    if (!title) {
      console.error('ERROR: --title <string> is required for task creation.');
      process.exit(1);
    }
    const description = opts.prompt || opts.desc || opts.description || '';
    const task = await defaultClient.createTask({
      title,
      description,
      requiredDepartment: opts.department || opts.d,
      requiredRole: opts.role || opts.r,
      priority: opts.priority || 'normal',
      assignedInstanceId: opts.assign,
      requiresApproval: Boolean(opts.approval),
      workspacePath: opts.workspace || opts.w,
    });
    console.log(`[ADE CLI] Task created: "${task.title}" (ID: ${task.taskId}, status: ${task.status})`);
    if (opts.dispatch) {
      console.log(`[ADE CLI] Dispatching task ${task.taskId}...`);
      const res = await defaultClient.dispatchTask(task.taskId);
      console.log(`  Dispatch result: ${res.message}`);
    }
  } else if (sub === 'list') {
    const tasks = await defaultClient.listTasks({
      status: opts.status,
      priority: opts.priority,
      department: opts.department || opts.d,
      search: opts.search,
    });
    console.log(`\n=== ADE HEADQUARTERS: TASKS (${tasks.length}) ===\n`);
    if (tasks.length === 0) {
      console.log('No tasks found.');
      return;
    }
    const pad = (s, l) => String(s || '').padEnd(l).slice(0, l);
    console.log(
      `${pad('TASK ID', 18)} ${pad('STATUS', 14)} ${pad('PRIORITY', 10)} ${pad('ASSIGNED AGENT', 20)} ${pad('DEPARTMENT', 22)} ${pad('TITLE', 36)}`
    );
    console.log('-'.repeat(120));
    for (const t of tasks) {
      console.log(
        `${pad(t.taskId, 18)} ${pad(t.status, 14)} ${pad(t.priority, 10)} ${pad(t.assignedAgentName || '-', 20)} ${pad(t.requiredDepartment || '-', 22)} ${pad(t.title, 36)}`
      );
    }
    console.log('');
  } else if (sub === 'show') {
    const taskId = opts.id || opts._[2];
    if (!taskId) {
      console.error('ERROR: --id <taskId> is required.');
      process.exit(1);
    }
    const task = await defaultClient.getTask(taskId);
    if (!task) {
      console.error(`Task "${taskId}" not found.`);
      process.exit(1);
    }
    console.log(JSON.stringify(task, null, 2));
  } else if (sub === 'dispatch') {
    const taskId = opts.id || opts._[2];
    if (!taskId) {
      console.error('ERROR: --id <taskId> is required.');
      process.exit(1);
    }
    console.log(`[ADE CLI] Dispatching task "${taskId}"...`);
    const res = await defaultClient.dispatchTask(taskId);
    console.log(`[ADE CLI] Dispatch response: ${res.message} (success: ${res.success})`);
  } else if (sub === 'cancel') {
    const taskId = opts.id || opts._[2];
    if (!taskId) {
      console.error('ERROR: --id <taskId> is required.');
      process.exit(1);
    }
    const reason = opts.reason || 'User cancelled via CLI';
    const ok = await defaultClient.cancelTask(taskId, reason);
    console.log(`[ADE CLI] Cancel task "${taskId}": ${ok ? 'OK' : 'FAILED'}`);
  } else if (sub === 'subtask') {
    const parentId = opts.parent || opts.p;
    if (!parentId) {
      console.error('ERROR: --parent <taskId> is required for subtask.');
      process.exit(1);
    }
    const title = opts.title || opts._[2];
    if (!title) {
      console.error('ERROR: --title <string> is required for subtask.');
      process.exit(1);
    }
    const subtask = await defaultClient.createSubtask(parentId, {
      title,
      description: opts.prompt || opts.desc || '',
      requiredDepartment: opts.department || opts.d,
      requiredRole: opts.role || opts.r,
      priority: opts.priority || 'normal',
    });
    console.log(`[ADE CLI] Subtask created under "${parentId}": ID ${subtask?.taskId}`);
  } else {
    console.error(`Unknown task subcommand: "${sub}". Options: create, list, show, dispatch, cancel, subtask`);
    process.exit(1);
  }
}

async function commandApproval(opts) {
  const sub = opts._[1] || 'list';
  if (sub === 'list') {
    const approvals = await defaultClient.listApprovals(opts.status);
    console.log(`\n=== ADE HEADQUARTERS: APPROVAL INBOX (${approvals.length}) ===\n`);
    if (approvals.length === 0) {
      console.log('No pending approvals.');
      return;
    }
    const pad = (s, l) => String(s || '').padEnd(l).slice(0, l);
    console.log(
      `${pad('APPROVAL ID', 18)} ${pad('STATUS', 12)} ${pad('RISK', 10)} ${pad('ACTION', 20)} ${pad('REQUESTED BY', 18)} ${pad('DETAILS', 38)}`
    );
    console.log('-'.repeat(120));
    for (const a of approvals) {
      console.log(
        `${pad(a.approvalId, 18)} ${pad(a.status, 12)} ${pad(a.riskLevel, 10)} ${pad(a.actionType, 20)} ${pad(a.requestedBy, 18)} ${pad(a.actionDetails, 38)}`
      );
    }
    console.log('');
  } else if (sub === 'decide') {
    const approvalId = opts.id || opts._[2];
    if (!approvalId) {
      console.error('ERROR: --id <approvalId> is required.');
      process.exit(1);
    }
    const decision = opts.decision;
    if (!decision || !['approve', 'approved', 'reject', 'rejected', 'defer', 'deferred'].includes(decision)) {
      console.error('ERROR: --decision <approve|reject|defer> is required.');
      process.exit(1);
    }
    const normalizedDecision = decision.startsWith('approve') ? 'approved' : decision.startsWith('reject') ? 'rejected' : 'deferred';
    const result = await defaultClient.decideApproval(approvalId, normalizedDecision, opts.reason);
    console.log(`[ADE CLI] Approval "${approvalId}" decided: ${result?.status || 'FAILED'}`);
  } else {
    console.error(`Unknown approval subcommand: "${sub}". Options: list, decide`);
    process.exit(1);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opts = parseArgs(args);
  const command = opts._[0];

  if (opts.help || !command) {
    printHelp();
    process.exit(0);
  }

  try {
    switch (command) {
      case 'launch':
        await commandLaunch(opts);
        break;
      case 'register':
        await commandRegister(opts);
        break;
      case 'list':
        await commandList(opts);
        break;
      case 'update':
        await commandUpdate(opts);
        break;
      case 'deregister':
        await commandDeregister(opts);
        break;
      case 'orchestrate':
        await commandOrchestrate(opts);
        break;
      case 'task':
        await commandTask(opts);
        break;
      case 'approval':
        await commandApproval(opts);
        break;
      default:
        console.error(`Unknown command: ${command}. Run with --help for usage.`);
        process.exit(1);
    }
  } catch (err) {
    console.error(`[ADE CLI] Error: ${err.message}`);
    process.exit(1);
  }
}

main();
