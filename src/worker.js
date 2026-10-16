/**
 * Implementation Worker Module (Google Antigravity CLI / Gemini)
 * Executes code modifications in the sandboxed target file under hardened least-privilege rules.
 * Enforces contract boundaries, file restrictions, and original user intent.
 */

const { AGY_EXE, DEFAULT_WORKER_TIMEOUT_MS } = require('./config');
const { runProcess } = require('./process');

/**
 * Invokes Antigravity CLI to implement the planned code changes.
 * @param {object} taskPlan
 * @param {string} workspacePath
 * @param {string} validatedTargetFile
 * @param {object} [options]
 * @param {object} [options.contract] Optional immutable task contract
 * @returns {Promise<object>}
 */
async function executeWorkerTask(taskPlan, workspacePath, validatedTargetFile, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_WORKER_TIMEOUT_MS;
  const contract = options.contract || null;

  const originalRequest = contract?.originalRequest || taskPlan.taskDescription;
  const allowedMods = contract?.allowedModifications || [validatedTargetFile];
  const forbidden = contract?.forbiddenPaths || [];

  const workerPrompt = `You are the Implementation Worker.
Do not inspect, read, or mutate any external files or directories outside this project.

ORIGINAL USER REQUEST:
"${originalRequest}"

TARGET FILE:
${validatedTargetFile}

IMPLEMENTATION INSTRUCTIONS:
${taskPlan.implementationInstructions}

ACCEPTANCE CRITERIA:
${taskPlan.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}

STRICT EXECUTION BOUNDARIES:
1. ONLY modify or create the allowed target file(s): ${allowedMods.join(', ')}
2. DO NOT modify or create any other files${forbidden.length > 0 ? ` (explicitly forbidden: ${forbidden.join(', ')})` : ''}.
3. Satisfy the user request exactly without introducing unwanted features, extraneous operations, or code regressions.
4. CRITICAL: Do NOT execute shell commands or test runners in the terminal. Apply file edits directly using file tools.`;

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
