/**
 * Reviewer & QA Module (OpenAI Codex / GPT)
 * Evaluates comprehensive Git diffs, scope compliance, and test evidence against acceptance criteria.
 */

const { CODEX_EXE, DEFAULT_REVIEW_TIMEOUT_MS } = require('./config');
const { runProcess, extractJSON } = require('./process');

/**
 * Invokes OpenAI Codex to review the implementation against contract and acceptance criteria.
 * @param {object} taskPlan
 * @param {string} gitDiff
 * @param {string} workspacePath
 * @param {object} [options]
 * @param {object} [options.contract]
 * @param {object} [options.scopeEvaluation]
 * @param {object} [options.testEvidence]
 * @returns {Promise<{review: object, rawResult: object}>}
 */
async function reviewTask(taskPlan, gitDiff, workspacePath, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_REVIEW_TIMEOUT_MS;
  const contract = options.contract || null;
  const scope = options.scopeEvaluation || null;

  const originalRequest = contract?.originalRequest || taskPlan.taskDescription;
  const targetFiles = contract?.targetFiles || [taskPlan.targetFile];

  let scopeSection = '';
  if (scope) {
    scopeSection = `
Scope & Boundary Enforcement:
Status: ${scope.valid ? 'PASSED (Strict boundary compliance)' : 'FAILED (Scope violation detected)'}
${scope.violations.length > 0 ? `Violations:\n${scope.violations.map((v) => `  - ${v}`).join('\n')}` : 'No unauthorized files were modified or created.'}
`;
  }

  let testSection = '';
  if (options.testEvidence) {
    const te = options.testEvidence;
    testSection = `
Automated Verification / Test Evidence:
Strategy: ${te.strategy || 'standard'}
Status: ${te.status || (te.passed ? 'PASSED' : 'FAILED')} (Exit Code: ${te.exitCode})
Command: ${te.command}
Output:
${te.output}
${te.status === 'TEST_NOT_CONFIGURED' ? 'NOTE: No automated tests were configured for this project. Do not fail the task solely because tests were not configured if the code satisfies the user requirements.' : ''}
`;
  }

  const qaPrompt = `You are the Reviewer / Quality Assurance agent.
Evaluate the implementation diff for ${targetFiles.join(', ')} against the user's original request and acceptance criteria.

Task ID: ${taskPlan.taskId}
Original User Request: "${originalRequest}"
Target File(s): ${targetFiles.join(', ')}

Acceptance Criteria:
${JSON.stringify(taskPlan.acceptanceCriteria, null, 2)}
${scopeSection}
Git Diff Produced by Implementation Worker:
${gitDiff || '(NO DIFF WAS GENERATED)'}
${testSection}
Review Instructions:
1. Verify whether the code changes strictly fulfill the user's request without adding unnecessary or unwanted features.
2. If there are Scope Violations (unauthorized files modified or forbidden paths touched), the implementation must be marked as FAILED with isApproved: false.
3. If all acceptance criteria are met, no regressions are introduced, and verification passed, approve the task.

Return ONLY a valid JSON object adhering to this schema:
{
  "taskId": "${taskPlan.taskId}",
  "reviewStatus": "PASSED" or "FAILED",
  "criteriaEvaluations": [
    {
      "criterion": "Criterion description",
      "satisfied": true or false,
      "evidence": "Explanation of whether criterion was satisfied"
    }
  ],
  "qaVerdict": "Summary of code quality, scope compliance, criteria verification, and test results",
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
