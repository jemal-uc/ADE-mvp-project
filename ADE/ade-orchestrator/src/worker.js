/**
 * Implementation Worker Module (Google Antigravity CLI / Gemini)
 * Executes code modifications in the sandboxed target file under hardened least-privilege rules.
 * Enforces contract boundaries, file restrictions, and original user intent.
 */

const fs = require('fs');
const path = require('path');
const { AGY_EXE, DEFAULT_WORKER_TIMEOUT_MS } = require('./config');
const { runProcess } = require('./process');
const { buildWorkerPrompt } = require('./context-builder');
const { defaultWorkspaceRegistry } = require('./workspace-registry');

/**
 * Validates prerequisites before attempting to spawn the implementation worker.
 *
 * @param {string} executable
 * @param {string} workspacePath
 * @param {object} [options]
 * @returns {{ ok: boolean, code?: string, reason?: string }}
 */
function preflightWorkerCheck(executableOrAgent, workspacePath = null, options = {}) {
  let executable;
  let targetWorkspace = workspacePath;

  if (targetWorkspace === null && typeof executableOrAgent === 'string') {
    targetWorkspace = executableOrAgent;
    executable = AGY_EXE;
  } else {
    executable = typeof executableOrAgent === 'string'
      ? executableOrAgent
      : (executableOrAgent?.executable || executableOrAgent?.bin || AGY_EXE);
  }

  // If executable is not a path with slashes, check if it exists on PATH or via which/where
  let exists = false;
  if (fs.existsSync(executable)) {
    exists = true;
  } else if (!executable.includes('/') && !executable.includes('\\')) {
    try {
      const { execSync } = require('child_process');
      const cmd = process.platform === 'win32' ? `where "${executable}"` : `which "${executable}"`;
      execSync(cmd, { stdio: 'ignore' });
      exists = true;
    } catch {
      exists = false;
    }
  }

  // 1. Executable presence
  if (!exists) {
    const reason = `Worker executable not found on PATH or disk: ${executable}`;
    return {
      ok: false,
      passed: false,
      code: 'EXECUTABLE_NOT_FOUND',
      reason,
      errors: [reason]
    };
  }

  // 2. Workspace boundary check (Centralized Workspace Registry)
  const resolvedWorkspace = path.resolve(targetWorkspace);
  const registry = options.registry || defaultWorkspaceRegistry;
  try {
    registry.validateWorkspace(resolvedWorkspace);
  } catch (err) {
    const reason = `Workspace path ${resolvedWorkspace} escapes authorized workspace boundaries: ${err.message}`;
    return {
      ok: false,
      passed: false,
      code: 'PERMISSION_DENIED',
      reason,
      errors: [reason]
    };
  }

  // 3. Workspace existence
  if (!fs.existsSync(resolvedWorkspace)) {
    const reason = `Workspace directory does not exist on disk: ${resolvedWorkspace}`;
    return {
      ok: false,
      passed: false,
      code: 'WORKSPACE_NOT_FOUND',
      reason,
      errors: [reason]
    };
  }

  // 4. Workspace write permission
  try {
    fs.accessSync(resolvedWorkspace, fs.constants.W_OK);
  } catch (err) {
    const reason = `Workspace directory lacks write permission: ${err.message}`;
    return {
      ok: false,
      passed: false,
      code: 'PERMISSION_DENIED',
      reason,
      errors: [reason]
    };
  }

  return { ok: true, passed: true, errors: [] };
}

/**
 * Invokes Antigravity CLI to implement the planned code changes.
 * @param {object} taskPlan
 * @param {string} workspacePath
 * @param {string} validatedTargetFile
 * @param {object} [options]
 * @param {object} [options.contract] Optional immutable task contract
 * @param {string|object} [options.revisionFeedback] Optional revision feedback
 * @returns {Promise<object>}
 */
async function executeWorkerTask(taskPlan, workspacePath, validatedTargetFile, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_WORKER_TIMEOUT_MS;
  const contract = options.contract || null;

  // Run preflight validation
  const preflight = preflightWorkerCheck(AGY_EXE, workspacePath, options);
  if (!preflight.ok) {
    return {
      taskId: taskPlan.taskId,
      agent: 'Google Antigravity CLI',
      exitCode: -1,
      durationMs: 0,
      timedOut: false,
      classification: preflight.code,
      pid: null,
      stdoutPreview: '',
      rawOutput: '',
      error: preflight.reason
    };
  }

  const workerPrompt = buildWorkerPrompt({
    contract,
    taskPlan,
    validatedTargetFile,
    revisionFeedback: options.revisionFeedback || null,
    options
  });

  const args = [];
  if (options.model && !options.model.includes(' / ')) {
    args.push('--model', options.model);
  }

  // Non-interactive headless execution requires auto-approving tool permissions
  // Scope and containment are strictly enforced by ADE preflight, ScopeGuard, and sandbox restrictions.
  args.push('--dangerously-skip-permissions');
  args.push('--sandbox');

  // Support native conversation continuation if session ID provided
  if (options.conversationId || options.sessionId) {
    args.push('--conversation', options.conversationId || options.sessionId);
  }

  // Pass prompt via -p argument (bounded by context-builder budgets to prevent ENAMETOOLONG)
  args.push('-p', workerPrompt);

  const { defaultClient: registryClient } = require('./agent-office-client');
  let heartbeatTimer = null;
  let activeInstanceId = null;

  const originalOnSpawn = options.onSpawn;
  const onSpawnHandler = (proc) => {
    if (typeof originalOnSpawn === 'function') {
      try { originalOnSpawn(proc); } catch {}
    }

    if (proc && proc.pid) {
      activeInstanceId = options.instanceId || `ade-worker-${taskPlan.taskId || Date.now().toString(36)}`;
      const agentName = options.agentName || process.env.ADE_AGENT_NAME || 'Atlas (Worker)';
      const role = options.role || process.env.ADE_ROLE || 'Implementation Worker';
      const department = options.department || process.env.ADE_DEPARTMENT || 'Software Engineering';
      const profileLabel = options.profileLabel || process.env.AGY_PROFILE_LABEL || process.env.ADE_PROFILE_LABEL || 'Account A';

      registryClient.registerAgent({
        instanceId: activeInstanceId,
        agentName,
        runtime: 'antigravity',
        processId: proc.pid,
        role,
        department,
        profileLabel,
        workspacePath,
        projectName: path.basename(workspacePath),
        sessionId: options.conversationId || options.sessionId,
        source: 'ade-cli',
      }).catch(() => {});

      heartbeatTimer = setInterval(() => {
        if (proc.pid && activeInstanceId) {
          registryClient.sendHeartbeat(activeInstanceId, proc.pid).catch(() => {});
        }
      }, 5000);
      if (heartbeatTimer.unref) heartbeatTimer.unref();
    }
  };

  const env = {
    ...(options.env || {}),
    AGY_PROFILE_LABEL: options.profileLabel || process.env.AGY_PROFILE_LABEL || 'Account A',
    ADE_PROFILE_LABEL: options.profileLabel || process.env.ADE_PROFILE_LABEL || 'Account A',
    ADE_AGENT_NAME: options.agentName || process.env.ADE_AGENT_NAME || 'Atlas (Worker)',
    ADE_ROLE: options.role || process.env.ADE_ROLE || 'Implementation Worker',
    ADE_DEPARTMENT: options.department || process.env.ADE_DEPARTMENT || 'Software Engineering',
  };

  let result;
  try {
    result = await runProcess(
      AGY_EXE,
      args,
      workspacePath,
      {
        timeoutMs,
        hardDeadlineMs: options.hardDeadlineMs || timeoutMs,
        softDeadlineMs: options.softDeadlineMs,
        startupGracePeriodMs: options.startupGracePeriodMs,
        noProgressTimeoutMs: options.noProgressTimeoutMs,
        softExtensionMs: options.softExtensionMs,
        maxSoftExtensions: options.maxSoftExtensions,
        watchPath: validatedTargetFile || workspacePath,
        onSpawn: onSpawnHandler,
        onProgress: options.onProgress,
        onSoftDeadline: options.onSoftDeadline,
        onDeadlineExtended: options.onDeadlineExtended,
        env,
      }
    );
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (activeInstanceId) {
      registryClient.deregisterAgent(activeInstanceId).catch(() => {});
    }
  }

  const classification = result.classification || (
    result.timedOut ? 'TIMEOUT' :
    (result.code !== 0 ? 'EXECUTION_FAILED' : 'STANDARD')
  );

  return {
    taskId: taskPlan.taskId,
    agent: 'Google Antigravity CLI',
    exitCode: result.code,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    classification,
    terminationTrigger: result.terminationTrigger || (result.timedOut ? 'HARD_DEADLINE_TIMEOUT' : 'NONE'),
    startupGracePeriodMs: result.startupGracePeriodMs || options.startupGracePeriodMs,
    effectiveInactivityDeadlineMs: result.effectiveInactivityDeadlineMs || options.noProgressTimeoutMs,
    configuredHardDeadlineMs: result.configuredHardDeadlineMs || options.hardDeadlineMs || timeoutMs,
    lastProgressType: result.lastProgressType || 'NONE',
    lastActivityElapsedMs: result.lastActivityElapsedMs || 0,
    extensionsUsed: result.extensionsUsed || 0,
    pid: result.pid,
    stdoutPreview: (result.stdout || '').substring(0, 500),
    rawOutput: result.stdout || '',
    error: result.stderr || ''
  };
}

module.exports = {
  preflightWorkerCheck,
  executeWorkerTask
};
