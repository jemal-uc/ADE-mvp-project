/**
 * Planning Agent Module (OpenAI Codex / GPT)
 * Analyzes repository requirements and generates structured task contracts.
 */

const { CODEX_EXE, DEFAULT_PLANNING_TIMEOUT_MS } = require('./config');
const { runProcess, extractJSON } = require('./process');
const { validateTargetPath, SecurityError } = require('./security');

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

  const systemPrompt = `You are a Senior System Analyst and Software Architect.
Analyze the repository in the current working directory to plan the following task:
"${taskPrompt}"

Produce a structured JSON implementation task adhering strictly to this schema:
{
  "taskId": "TASK-${Date.now()}",
  "targetFile": "path/to/target/file.js",
  "taskDescription": "Clear description of the feature or fix",
  "acceptanceCriteria": [
    "Specific verifiable criterion 1",
    "Specific verifiable criterion 2"
  ],
  "implementationInstructions": "Exact technical instructions for the implementation worker"
}

CRITICAL RULES:
1. Target file MUST be a local file path inside the current workspace.
2. Provide explicit, unambiguous acceptance criteria that can be evaluated against a git diff.
3. Return ONLY the raw JSON object. Do not include markdown codeblocks or surrounding conversational text.
4. Do NOT instruct the worker to run terminal commands, shell commands, or test runners. Focus instructions strictly on the file edits to make in the target file. Testing is executed separately by the orchestrator.`;

  const args = ['exec', '--sandbox', 'workspace-write'];
  if (options.model && !options.model.includes(' / ')) {
    args.push('-m', options.model);
  }
  args.push(systemPrompt);

  const result = await runProcess(
    CODEX_EXE,
    args,
    workspacePath,
    { timeoutMs }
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
