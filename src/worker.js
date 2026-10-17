/**
 * Implementation Worker Module (Google Antigravity CLI / Gemini)
 * Executes code modifications in the sandboxed target file under hardened least-privilege rules.
 * Enforces contract boundaries, file restrictions, and original user intent.
 */

const { AGY_EXE, DEFAULT_WORKER_TIMEOUT_MS } = require('./config');
const { runProcess } = require('./process');
const { buildWorkerPrompt } = require('./context-builder');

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

  const workerPrompt = buildWorkerPrompt({
    contract,
    taskPlan,
    validatedTargetFile,
    revisionFeedback: options.revisionFeedback || null,
    options
  });

  // Explicit safety: Never pass --dangerously-skip-permissions
  const args = [];
  if (options.model && !options.model.includes(' / ')) {
    args.push('--model', options.model);
  }
  args.push('-p', workerPrompt);

  const result = await runProcess(
    AGY_EXE,
    args,
    workspacePath,
    { timeoutMs, onSpawn: options.onSpawn }
  );

  return {
    taskId: taskPlan.taskId,
    agent: 'Google Antigravity CLI',
    exitCode: result.code,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    classification: result.classification || (result.timedOut ? 'TIMEOUT' : 'STANDARD'),
    pid: result.pid,
    stdoutPreview: result.stdout.substring(0, 500),
    rawOutput: result.stdout,
    error: result.stderr
  };
}

module.exports = {
  executeWorkerTask
};
