/**
 * Preflight Task Recovery Coordinator (Phase 10.11.1)
 *
 * Provides safe, two-phase recovery for tasks that failed before Planner
 * or Worker execution ever started (e.g. historical task TASK-1792283377867-p33i).
 *
 * Enforces:
 * - Verification that no implementation actually occurred (zero diff, no checkpoint)
 * - Validation that target workspace is inside authorized roots
 * - External file drift detection
 * - Mandatory provider readiness check before recovery confirmation
 * - Single-use cryptographic recovery confirmation tokens (RTOK-REC-...)
 * - Preservation of historical failure records in execution attempts
 * - Clean dispatch into current orchestration pipeline
 */

const fs = require('fs');
const path = require('path');
const {
  getTask,
  upsertTask,
  createExecutionAttempt,
  updateExecutionAttempt,
  createResumeConfirmationToken,
  verifyAndConsumeResumeConfirmationToken
} = require('./db');
const { defaultProviderResolver } = require('./provider-resolver');
const { defaultWorkspaceRegistry } = require('./workspace-registry');
const { TASK_STATES } = require('./state-machine');
const { createUserIntent } = require('./intent');
const { detectProjectEnvironment } = require('./project-intelligence/environment');

/**
 * Checks if a task is eligible for preflight recovery.
 *
 * @param {string} taskId
 * @returns {Promise<{
 *   eligible: boolean,
 *   reason: string,
 *   task?: object,
 *   externalFiles?: string[],
 *   providers?: object,
 *   reconciledIntent?: object
 * }>}
 */
async function evaluatePreflightRecoveryEligibility(taskOrId) {
  const task = (typeof taskOrId === 'object' && taskOrId !== null && taskOrId.status)
    ? taskOrId
    : getTask(typeof taskOrId === 'object' && taskOrId !== null ? taskOrId.id : taskOrId);
  if (!task) {
    const id = typeof taskOrId === 'object' && taskOrId !== null ? taskOrId.id : taskOrId;
    return {
      eligible: false,
      reason: `Task not found: "${id}"`
    };
  }

  // 1. Task must be in FAILED status
  if (task.status !== TASK_STATES.FAILED) {
    return {
      eligible: false,
      reason: `Task status is "${task.status}". Only FAILED tasks that aborted before implementation can be recovered.`
    };
  }

  // 2. Verify no implementation actually occurred
  const hasPlan = task.plan !== null && task.plan !== undefined;
  const hasDiff = task.gitDiff !== null && task.gitDiff !== undefined;
  const hasCheckpoint = task.latestCheckpointId !== null && task.latestCheckpointId !== undefined;
  const isPreflightFailure = (
    task.error?.name === 'CodexPreflightError' ||
    task.error?.name === 'ProviderPreflightError' ||
    String(task.error?.code || '').startsWith('PROVIDER_') ||
    (task.durationMs && task.durationMs < 10000)
  );

  if ((hasPlan && hasDiff) || hasCheckpoint || !isPreflightFailure) {
    return {
      eligible: false,
      reason: 'Task executed past preflight and may contain partial implementation. Use Checkpoint Resumption instead.'
    };
  }

  // 3. Validate authorized workspace
  let canonicalWorkspace;
  try {
    canonicalWorkspace = defaultWorkspaceRegistry.validateWorkspace(task.workspace);
  } catch (err) {
    return {
      eligible: false,
      reason: `Workspace "${task.workspace}" is not authorized: ${err.message}`
    };
  }

  // 4. Check for external file drift in workspace
  const externalFiles = [];
  try {
    if (fs.existsSync(canonicalWorkspace)) {
      const entries = fs.readdirSync(canonicalWorkspace, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === '.orchestrator' || entry.name === '.git' || entry.name === 'node_modules') continue;
        externalFiles.push(entry.name);
      }
    }
  } catch {}

  // 5. Check current provider readiness
  const codexHealth = await defaultProviderResolver.checkHealth('codex');
  const agyHealth = await defaultProviderResolver.checkHealth('antigravity');

  const providersReady = codexHealth.status === 'HEALTHY' && agyHealth.status === 'HEALTHY';

  // 6. Reconcile user intent
  let reconciledIntent = null;
  try {
    reconciledIntent = createUserIntent(task.prompt, canonicalWorkspace);
  } catch {}

  return {
    eligible: providersReady,
    reason: providersReady
      ? 'Task is eligible for preflight recovery.'
      : `Cannot recover task: providers not ready (Codex: ${codexHealth.status}, Antigravity: ${agyHealth.status}). Configure valid provider executables in Settings first.`,
    task,
    externalFiles,
    providers: {
      codex: codexHealth,
      antigravity: agyHealth
    },
    reconciledIntent
  };
}

/**
 * Previews preflight recovery and generates a single-use confirmation token.
 *
 * @param {string} taskId
 * @param {object} [options]
 * @returns {Promise<{
 *   ok: boolean,
 *   eligible: boolean,
 *   reason?: string,
 *   token?: string,
 *   expiresAt?: string,
 *   preview?: object
 * }>}
 */
async function previewPreflightRecovery(taskId, options = {}) {
  const evalResult = await evaluatePreflightRecoveryEligibility(taskId);
  if (!evalResult.eligible) {
    return {
      ok: false,
      eligible: false,
      reason: evalResult.reason,
      providers: evalResult.providers
    };
  }

  const { task } = evalResult;

  // Generate single-use confirmation token (TTL 5 minutes)
  const tokenRecord = createResumeConfirmationToken({
    taskId,
    checkpointId: 'PREFLIGHT_RECOVERY_NO_CHECKPOINT',
    projectRoot: task.workspace,
    attemptNumber: 2,
    ttlMs: 300000
  });

  return {
    ok: true,
    eligible: true,
    taskId,
    token: tokenRecord.token,
    expiresAt: tokenRecord.expiresAt,
    preview: {
      prompt: task.prompt,
      workspace: task.workspace,
      targetPlatform: evalResult.reconciledIntent?.targetPlatform || 'web',
      deliverableType: evalResult.reconciledIntent?.deliverableType || 'APPLICATION',
      externalFilesCount: evalResult.externalFiles.length,
      externalFiles: evalResult.externalFiles.slice(0, 10),
      providers: {
        codex: {
          path: evalResult.providers.codex.executablePath,
          version: evalResult.providers.codex.version,
          status: evalResult.providers.codex.status
        },
        antigravity: {
          path: evalResult.providers.antigravity.executablePath,
          version: evalResult.providers.antigravity.version,
          status: evalResult.providers.antigravity.status
        }
      },
      originalFailure: {
        code: task.error?.code || 'PREFLIGHT_FAILURE',
        message: task.error?.message,
        durationMs: task.durationMs
      }
    }
  };
}

/**
 * Confirms preflight recovery using a single-use token and dispatches execution.
 *
 * @param {string} taskId
 * @param {string} token
 * @param {object} [options]
 * @param {object} [options.engine] OrchestrationEngine instance
 * @returns {Promise<{
 *   success: boolean,
 *   taskId: string,
 *   attemptId: string,
 *   status: string
 * }>}
 */
async function confirmPreflightRecovery(taskId, token, options = {}) {
  if (!token || typeof token !== 'string') {
    throw new Error('Recovery confirmation token is required.');
  }

  // 1. Atomically verify and consume the token
  let tokenRecord;
  try {
    tokenRecord = verifyAndConsumeResumeConfirmationToken(token, taskId);
  } catch (err) {
    const error = new Error(`Invalid recovery token: ${err.message}`);
    error.code = 'INVALID_RECOVERY_TOKEN';
    error.statusCode = err.statusCode || 409;
    throw error;
  }

  // 2. Re-evaluate eligibility
  const evalResult = await evaluatePreflightRecoveryEligibility(taskId);
  if (!evalResult.eligible) {
    throw new Error(`Cannot recover task: ${evalResult.reason}`);
  }

  const { task } = evalResult;

  // 3. Create ExecutionAttempt recording the recovery attempt
  const attempt = createExecutionAttempt({
    taskId,
    attemptNumber: tokenRecord.attemptNumber || 2,
    stage: 'PLANNING',
    provider: 'codex',
    timeoutDeadlineMs: Date.now() + 600000,
    status: 'ACTIVE',
    diagnostics: {
      recoveryType: 'PREFLIGHT_RECOVERY',
      originalError: task.error,
      recoveredAt: new Date().toISOString()
    }
  });

  // 4. Update task state back to QUEUED for execution
  upsertTask({
    id: taskId,
    status: TASK_STATES.QUEUED,
    currentAttemptId: attempt.id,
    error: null,
    updatedAt: new Date().toISOString()
  });

  // 5. Asynchronously dispatch engine execution if engine provided
  const engine = options.engine || (global.__adeEngine);
  if (engine && typeof engine.executeTask === 'function') {
    setImmediate(() => {
      engine.executeTask(taskId).catch((err) => {
        console.error(`[RECOVERY] Failed to execute recovered task ${taskId}:`, err);
      });
    });
  }

  return {
    success: true,
    taskId,
    attemptId: attempt.id,
    status: TASK_STATES.QUEUED
  };
}

module.exports = {
  evaluatePreflightRecoveryEligibility,
  previewPreflightRecovery,
  confirmPreflightRecovery
};
