/**
 * Reviewer & QA Module (OpenAI Codex / GPT)
 * Evaluates comprehensive Git diffs, scope compliance, and test evidence against acceptance criteria.
 */

const { CODEX_EXE, DEFAULT_REVIEW_TIMEOUT_MS } = require('./config');
const { runProcess, extractJSON } = require('./process');
const { buildReviewerPrompt } = require('./context-builder');
const { checkCodexPreflight, CodexPreflightError } = require('./codex-preflight');

/**
 * Invokes OpenAI Codex to review the implementation against contract and acceptance criteria.
 * @param {object} taskPlan
 * @param {string} gitDiff
 * @param {string} workspacePath
 * @param {object} [options]
 * @param {object} [options.contract]
 * @param {object} [options.scopeEvaluation]
 * @param {object} [options.testEvidence]
 * @param {string|object} [options.revisionFeedback]
 * @returns {Promise<{review: object, rawResult: object}>}
 */
async function reviewTask(taskPlan, gitDiff, workspacePath, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_REVIEW_TIMEOUT_MS;

  // Run Codex preflight check (validates ADE authorization, Git trust, and cli options)
  const preflight = checkCodexPreflight(workspacePath, options);
  if (!preflight.ok) {
    throw new CodexPreflightError(preflight.status, preflight.error, preflight);
  }

  const contract = options.contract || null;
  const scope = options.scopeEvaluation || null;

  const originalRequest = contract?.originalRequest || taskPlan.taskDescription;
  const targetFiles = contract?.targetFiles || [taskPlan.targetFile];
  const criteria = contract?.acceptanceCriteria || taskPlan.acceptanceCriteria || [];

  const qaPrompt = buildReviewerPrompt({
    taskId: taskPlan.taskId,
    originalRequest,
    targetFiles,
    criteria,
    scopeEvaluation: scope,
    gitDiff,
    testEvidence: options.testEvidence || null,
    revisionFeedback: options.revisionFeedback || null
  });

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
    { timeoutMs, input: qaPrompt }
  );

  if (result.timedOut) {
    throw new Error(`QA Review phase timed out after ${timeoutMs}ms.`);
  }

  const parsedQA = extractJSON(result.stdout);
  if (!parsedQA) {
    return {
      review: {
        taskId: taskPlan.taskId,
        reviewStatus: 'FAILED',
        criteriaEvaluations: [],
        qaVerdict: `Failed to parse structured QA review: ${result.stdout.substring(0, 300)}`,
        isApproved: false
      },
      rawResult: result
    };
  }

  // Ensure backwards compatibility with criteriaEvaluations field names (met / satisfied)
  if (Array.isArray(parsedQA.criteriaEvaluations)) {
    parsedQA.criteriaEvaluations = parsedQA.criteriaEvaluations.map((item) => ({
      criterion: item.criterion || '',
      satisfied: item.satisfied !== undefined ? Boolean(item.satisfied) : Boolean(item.met),
      evidence: item.evidence || item.notes || ''
    }));
  }

  return {
    review: parsedQA,
    rawResult: result
  };
}

module.exports = {
  reviewTask
};
