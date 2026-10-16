/**
 * Reviewer & QA Module (OpenAI Codex / GPT)
 * Evaluates Git diffs against acceptance criteria and produces structured QA reports.
 */

const { CODEX_EXE, DEFAULT_REVIEW_TIMEOUT_MS } = require('./config');
const { runProcess, extractJSON } = require('./process');

/**
 * Invokes OpenAI Codex to review the Git diff against acceptance criteria.
 * @param {object} taskPlan
 * @param {string} gitDiff
 * @param {string} workspacePath
 * @param {object} [options]
 * @returns {Promise<{review: object, rawResult: object}>}
 */
async function reviewTask(taskPlan, gitDiff, workspacePath, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_REVIEW_TIMEOUT_MS;

  const qaPrompt = `You are the Reviewer / Quality Assurance agent.
Evaluate the following Git diff for ${taskPlan.targetFile} against the specified acceptance criteria.

Task ID: ${taskPlan.taskId}
Task Description: ${taskPlan.taskDescription}
Acceptance Criteria:
${JSON.stringify(taskPlan.acceptanceCriteria, null, 2)}

Git Diff Produced by Implementation Worker:
${gitDiff || '(NO DIFF WAS GENERATED)'}
${options.testEvidence ? `
Automated Test Evidence:
Command: ${options.testEvidence.command}
Status: ${options.testEvidence.passed ? 'PASSED' : 'FAILED'} (Exit Code: ${options.testEvidence.exitCode})
Output:
${options.testEvidence.output}
` : ''}
Evaluate whether every criterion is strictly met, code quality is preserved, and no defects or regressions are introduced.
Return ONLY a valid JSON object adhering to this schema:
{
  "taskId": "${taskPlan.taskId}",
  "reviewStatus": "PASSED" or "FAILED",
  "criteriaEvaluations": [
    {
      "criterion": "Criterion description",
      "met": true or false,
      "notes": "Explanation of whether criterion was satisfied"
    }
  ],
  "qaVerdict": "Summary of code quality, criteria verification, and test results",
  "isApproved": true or false
}

Return raw JSON only without markdown formatting.`;

  const args = ['exec', '--sandbox', 'workspace-write'];
  if (options.model && !options.model.includes(' / ')) {
    args.push('-m', options.model);
  }
  args.push(qaPrompt);

  const result = await runProcess(
    CODEX_EXE,
    args,
    workspacePath,
    { timeoutMs }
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

  return {
    review: parsedQA,
    rawResult: result
  };
}

module.exports = {
  reviewTask
};
