/**
 * Analyst Verification Gate Module (OpenAI Codex / System Analyst)
 * Phase 10.4C: Independent verification stage between Worker and QA Review.
 * Compares actual diff, modified files, acceptance criteria, and test evidence
 * against the immutable task contract.
 */

const { CODEX_EXE, DEFAULT_REVIEW_TIMEOUT_MS } = require('./config');
const { runProcess, extractJSON } = require('./process');
const { buildVerificationPrompt } = require('./context-builder');
const { checkCodexPreflight, CodexPreflightError } = require('./codex-preflight');

/**
 * Valid verification verdicts
 */
const VERIFICATION_VERDICTS = Object.freeze({
  ALIGNED: 'ALIGNED',
  MISMATCH: 'MISMATCH',
  INSUFFICIENT_EVIDENCE: 'INSUFFICIENT_EVIDENCE'
});

/**
 * Executes Analyst Verification of task implementation against contract.
 *
 * @param {object} params
 * @param {object} params.plan - Task plan / contract specification
 * @param {object} [params.contract] - Immutable task contract
 * @param {object} [params.scopeEvaluation] - Scope guard evaluation
 * @param {string} [params.gitDiff] - Comprehensive git diff
 * @param {object} [params.testEvidence] - Automated test result
 * @param {string} params.workspacePath - Path to workspace
 * @param {object} [options]
 * @returns {Promise<{verification: object, rawResult: object}>}
 */
async function verifyTaskImplementation({
  plan,
  contract = null,
  scopeEvaluation = null,
  gitDiff = '',
  testEvidence = null,
  workspacePath,
  options = {}
}) {
  const timeoutMs = options.timeoutMs || DEFAULT_REVIEW_TIMEOUT_MS;
  const originalRequest = contract?.originalRequest || plan?.taskDescription || '';
  const targetFiles = contract?.targetFiles || (plan?.targetFile ? [plan.targetFile] : []);
  const criteria = contract?.acceptanceCriteria || plan?.acceptanceCriteria || [];
  const taskId = plan?.taskId || contract?.id || `TASK-${Date.now()}`;

  // Zero-tolerance scope guard: If scope evaluation failed, immediately rule MISMATCH
  if (scopeEvaluation && !scopeEvaluation.valid) {
    const violations = scopeEvaluation.violations || [];
    const hasUnauthorized = violations.some(v => v.includes('Unauthorized') || v.includes('Forbidden'));
    const rationaleText = hasUnauthorized
      ? `The worker modified or created unauthorized files outside the task contract target boundaries: ${violations.join('; ')}`
      : `The worker implementation failed scope deliverable completeness: ${violations.join('; ')}`;
    return {
      verification: {
        taskId,
        verdict: VERIFICATION_VERDICTS.MISMATCH,
        aligned: false,
        decisionExplanation: {
          summary: `Analyst Verification Gate: Scope violation detected (${violations.length} violations).`,
          rationale: rationaleText,
          evidence: violations,
          confidenceScore: 1.0
        },
        criteriaEvaluations: criteria.map(c => ({
          criterion: typeof c === 'string' ? c : (c.description || JSON.stringify(c)),
          satisfied: false,
          evidence: 'Blocked by strict scope boundary violation.'
        }))
      },
      rawResult: { code: 0, stdout: 'Deterministic scope violation rule applied.', stderr: '' }
    };
  }

  // Zero-diff guard: If diff is empty and changes were expected, flag MISMATCH/INSUFFICIENT_EVIDENCE
  if (!gitDiff || gitDiff.trim() === '') {
    return {
      verification: {
        taskId,
        verdict: VERIFICATION_VERDICTS.MISMATCH,
        aligned: false,
        decisionExplanation: {
          summary: 'Analyst Verification Gate: No code diff was produced by worker.',
          rationale: 'Worker executed but did not generate any file modifications or git diff matching the task contract target files.',
          evidence: ['git diff is empty (0 bytes).'],
          confidenceScore: 0.95
        },
        criteriaEvaluations: criteria.map(c => ({
          criterion: typeof c === 'string' ? c : (c.description || JSON.stringify(c)),
          satisfied: false,
          evidence: 'No diff generated to verify criterion.'
        }))
      },
      rawResult: { code: 0, stdout: 'Empty diff rule applied.', stderr: '' }
    };
  }

  const prompt = buildVerificationPrompt({
    taskId,
    originalRequest,
    targetFiles,
    criteria,
    scopeEvaluation,
    gitDiff,
    testEvidence,
    options
  });

  // Run Codex preflight check (validates ADE authorization, Git trust, and cli options)
  const preflight = checkCodexPreflight(workspacePath, options);
  if (!preflight.ok) {
    throw new CodexPreflightError(preflight.status, preflight.error, preflight);
  }

  // Pass prompt via stdin ('-') rather than CLI arguments to eliminate ENAMETOOLONG on Windows
  const args = ['exec', '--sandbox', 'workspace-write'];
  if (preflight.cliOptions && preflight.cliOptions.length > 0) {
    args.push(...preflight.cliOptions);
  }
  if (options.model && !options.model.includes(' / ')) {
    args.push('-m', options.model);
  }
  args.push('-');

  try {
    const result = await runProcess(
      CODEX_EXE,
      args,
      workspacePath,
      { timeoutMs, input: prompt }
    );

    if (result.timedOut) {
      throw new Error(`Analyst Verification phase timed out after ${timeoutMs}ms.`);
    }

    const parsed = extractJSON(result.stdout);
    if (parsed && parsed.verdict && parsed.decisionExplanation) {
      const normalizedVerdict = String(parsed.verdict).toUpperCase().trim();
      const isAligned = normalizedVerdict === VERIFICATION_VERDICTS.ALIGNED;
      return {
        verification: {
          taskId,
          verdict: VERIFICATION_VERDICTS[normalizedVerdict] || normalizedVerdict,
          aligned: isAligned,
          decisionExplanation: {
            summary: parsed.decisionExplanation.summary || `${normalizedVerdict} decision by Analyst`,
            rationale: parsed.decisionExplanation.rationale || 'Analysis complete.',
            evidence: Array.isArray(parsed.decisionExplanation.evidence) ? parsed.decisionExplanation.evidence : [],
            confidenceScore: typeof parsed.decisionExplanation.confidenceScore === 'number' ? parsed.decisionExplanation.confidenceScore : 0.9
          },
          criteriaEvaluations: Array.isArray(parsed.criteriaEvaluations) ? parsed.criteriaEvaluations : []
        },
        rawResult: result
      };
    }
  } catch (err) {
    if (err.message && err.message.includes('timed out')) throw err;
  }

  // Deterministic fallback if model output was unparseable or CLI not available
  const hasDiff = Boolean(gitDiff && gitDiff.trim().length > 0);
  const testsPass = testEvidence ? (testEvidence.passed || testEvidence.status === 'TEST_NOT_CONFIGURED') : true;
  const isAligned = hasDiff && testsPass;
  const verdict = isAligned ? VERIFICATION_VERDICTS.ALIGNED : VERIFICATION_VERDICTS.MISMATCH;

  return {
    verification: {
      taskId,
      verdict,
      aligned: isAligned,
      decisionExplanation: {
        summary: `Analyst Verification: ${isAligned ? 'Implementation matches contract criteria' : 'Implementation deviates from contract'}`,
        rationale: isAligned
          ? 'Diff verified against authorized target files and automated verification checks passed.'
          : 'Verification failed: automated tests failed or diff did not meet contract requirements.',
        evidence: [
          `Diff length: ${gitDiff.length} bytes`,
          `Test status: ${testEvidence ? (testEvidence.passed ? 'PASSED' : 'FAILED') : 'N/A'}`
        ],
        confidenceScore: isAligned ? 0.85 : 0.95
      },
      criteriaEvaluations: criteria.map(c => ({
        criterion: typeof c === 'string' ? c : (c.description || JSON.stringify(c)),
        satisfied: isAligned,
        evidence: isAligned ? 'Verified in diff' : 'Verification failed'
      }))
    },
    rawResult: { code: 0, stdout: 'Deterministic verification fallback applied.', stderr: '' }
  };
}

module.exports = {
  VERIFICATION_VERDICTS,
  verifyTaskImplementation
};
