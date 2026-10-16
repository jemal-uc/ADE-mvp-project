/**
 * Implementation Worker Module (Google Antigravity CLI / Gemini)
 * Executes code modifications in the sandboxed target file under hardened least-privilege rules.
 */

const { AGY_EXE, DEFAULT_WORKER_TIMEOUT_MS } = require('./config');
const { runProcess } = require('./process');

/**
 * Invokes Antigravity CLI to implement the planned code changes.
 * @param {object} taskPlan
 * @param {string} workspacePath
 * @param {string} validatedTargetFile
 * @param {object} [options]
 * @returns {Promise<object>}
 */
async function executeWorkerTask(taskPlan, workspacePath, validatedTargetFile, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_WORKER_TIMEOUT_MS;

  const workerPrompt = `Do not inspect, read, or mutate any external files or directories outside this project.
In file ${validatedTargetFile}:
${taskPlan.implementationInstructions}

Task Description: ${taskPlan.taskDescription}
Acceptance Criteria:
${taskPlan.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}

Modify ${validatedTargetFile} directly using file editing tools to satisfy all criteria cleanly without introducing regressions.
CRITICAL: Do NOT execute shell commands or test runners in the terminal. Apply file edits directly to ${validatedTargetFile}.`;

  // Explicit safety: Never pass --dangerously-skip-permissions
  const args = [];
  if (options.model && !options.model.includes(' / ')) {
    let model = options.model;
    if (model === 'gemini-2.5-pro') model = 'gemini-3.8-flash-high';
    args.push('--model', model);
  }
  args.push('-p', workerPrompt);

  const result = await runProcess(
    AGY_EXE,
    args,
    workspacePath,
    { timeoutMs }
  );

  return {
    taskId: taskPlan.taskId,
    agent: 'Google Antigravity CLI',
    exitCode: result.code,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    stdoutPreview: result.stdout.substring(0, 500),
    rawOutput: result.stdout,
    error: result.stderr
  };
}

module.exports = {
  executeWorkerTask
};
