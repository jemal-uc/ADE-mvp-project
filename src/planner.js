/**
 * Planning Agent Module (OpenAI Codex / GPT)
 * Analyzes repository requirements and generates structured task contracts.
 */

const { CODEX_EXE, DEFAULT_PLANNING_TIMEOUT_MS } = require('./config');
const { runProcess, extractJSON } = require('./process');
const { validateTargetPath, SecurityError } = require('./security');
const { buildAnalystPrompt } = require('./context-builder');
const { checkCodexPreflight, CodexPreflightError } = require('./codex-preflight');

/**
 * Validates the schema of a parsed task contract.
 * @param {object} plan
 */
function validateTaskContract(plan) {
  if (!plan || typeof plan !== 'object') {
    throw new Error('Task contract must be a non-null JSON object.');
  }
  if (!plan.taskId || typeof plan.taskId !== 'string') {
    throw new Error('Task contract is missing required string property "taskId".');
  }
  if (!plan.targetFile || typeof plan.targetFile !== 'string') {
    throw new Error('Task contract is missing required string property "targetFile".');
  }
  if (!plan.taskDescription || typeof plan.taskDescription !== 'string') {
    throw new Error('Task contract is missing required string property "taskDescription".');
  }
  if (!Array.isArray(plan.acceptanceCriteria) || plan.acceptanceCriteria.length === 0) {
    throw new Error('Task contract must provide non-empty array "acceptanceCriteria".');
  }
  if (!plan.implementationInstructions || typeof plan.implementationInstructions !== 'string') {
    throw new Error('Task contract is missing required string property "implementationInstructions".');
  }
}

/**
 * Invokes OpenAI Codex to plan the implementation task.
 * @param {string} taskPrompt High-level user or system task request
 * @param {string} workspacePath Validated workspace path
 * @param {object} [options]
 * @returns {Promise<{taskPlan: object, validatedTargetFile: string, rawResult: object}>}
 */
async function planTask(taskPrompt, workspacePath, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_PLANNING_TIMEOUT_MS;

  // Run Codex preflight check (validates ADE authorization, Git trust, and cli options)
  const preflight = checkCodexPreflight(workspacePath, options);
  if (!preflight.ok) {
    throw new CodexPreflightError(preflight.status, preflight.error, preflight);
  }

  const systemPrompt = buildAnalystPrompt(taskPrompt, workspacePath, options);

  // Pass prompt via stdin ('-') rather than CLI arguments to eliminate ENAMETOOLONG on Windows
  const args = ['exec', '--sandbox', 'workspace-write'];
  if (preflight.cliOptions && preflight.cliOptions.length > 0) {
    args.push(...preflight.cliOptions);
  }
  if (options.model && !options.model.includes(' / ')) {
    args.push('-m', options.model);
  }
  args.push('-');

  const result = await runProcess(
    CODEX_EXE,
    args,
    workspacePath,
    { timeoutMs, input: systemPrompt }
  );

  if (result.timedOut) {
    throw new Error(`Planning phase timed out after ${timeoutMs}ms.`);
  }

  if (result.code !== 0 && !result.stdout) {
    throw new Error(`Codex planning failed with exit code ${result.code}: ${result.stderr}`);
  }

  const parsedPlan = extractJSON(result.stdout);
  if (!parsedPlan) {
    throw new Error(`Failed to parse valid JSON task contract from Codex planning output:\n${result.stdout}`);
  }

  // Validate contract schema
  validateTaskContract(parsedPlan);

  // Validate target file confinement (throws SecurityError if path escapes workspace)
  const validatedTargetFile = validateTargetPath(workspacePath, parsedPlan.targetFile);

  return {
    taskPlan: parsedPlan,
    validatedTargetFile,
    rawResult: result
  };
}

module.exports = {
  planTask,
  validateTaskContract
};
