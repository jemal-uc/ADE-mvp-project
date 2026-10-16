/**
 * Main Orchestration Pipeline Coordinator
 * Coordinates Planning (Codex) -> Execution (Antigravity) -> Telemetry -> Review (Codex).
 */

const { validateWorkspace, SecurityError } = require('./security');
const { runProcess } = require('./process');
const { planTask } = require('./planner');
const { executeWorkerTask } = require('./worker');
const { captureGitTelemetry } = require('./telemetry');
const { reviewTask } = require('./reviewer');
const { AuditLogger } = require('./logger');

/**
 * Executes a full multi-agent orchestration lifecycle.
 * @param {object} options
 * @param {string} options.task High-level task description
 * @param {string} options.workspace Workspace directory path
 * @param {string} [options.testCmd] Optional automated test command
 * @param {object} [options.timeouts] Per-phase timeout overrides
 * @param {function} [options.onProgress] Optional progress callback
 * @returns {Promise<object>} Orchestration execution result
 */
async function orchestrate(options) {
  const { task, workspace, testCmd, timeouts = {}, onProgress = () => {} } = options;

  if (!task || typeof task !== 'string') {
    throw new Error('Task prompt is required.');
  }

  // 1. Workspace Validation & Security Boundary Check
  onProgress('Validating workspace security boundary...', 'INIT');
  const validatedWorkspace = validateWorkspace(workspace);

  // 2. Audit Logger Initialization
  const logger = new AuditLogger(validatedWorkspace);
  onProgress(`Initialized Orchestration ID: ${logger.orchestrationId}`, 'INIT');

  try {
    // 3. Phase 1: Planning by OpenAI Codex
    onProgress('Phase 1: Planning task with OpenAI Codex...', 'PLANNING');
    const planResult = await planTask(task, validatedWorkspace, {
      timeoutMs: timeouts.planning
    });

    logger.setPhase('planning', {
      status: 'SUCCESS',
      exitCode: planResult.rawResult.code,
      durationMs: planResult.rawResult.durationMs,
      taskPlan: planResult.taskPlan,
      validatedTargetFile: planResult.validatedTargetFile
    });
    onProgress(`Task planned: ${planResult.taskPlan.taskId} (${planResult.taskPlan.acceptanceCriteria.length} acceptance criteria)`, 'PLANNING');

    // 4. Phase 2: Implementation Worker by Google Antigravity
    onProgress(`Phase 2: Executing implementation with Google Antigravity worker on ${planResult.taskPlan.targetFile}...`, 'WORKER');
    const workerResult = await executeWorkerTask(
      planResult.taskPlan,
      validatedWorkspace,
      planResult.validatedTargetFile,
      { timeoutMs: timeouts.worker }
    );

    logger.setPhase('workerImplementation', workerResult);
    if (workerResult.timedOut) {
      logger.setStatus('FAILED_WORKER_TIMEOUT');
      const logPath = logger.save();
      return {
        success: false,
        status: 'FAILED_WORKER_TIMEOUT',
        error: `Worker execution timed out after ${workerResult.durationMs}ms.`,
        logPath,
        loggerRecord: logger.getRecord()
      };
    }
    onProgress(`Worker finished (Exit Code: ${workerResult.exitCode}, Duration: ${(workerResult.durationMs / 1000).toFixed(1)}s)`, 'WORKER');

    // 5. Phase 3: Telemetry & Git Diff Capture
    onProgress('Phase 3: Capturing local Git diff and telemetry...', 'TELEMETRY');
    const telemetry = captureGitTelemetry(validatedWorkspace);
    logger.setPhase('telemetry', telemetry);

    if (!telemetry.hasDiff) {
      onProgress('Warning: No git diff was produced by implementation worker.', 'TELEMETRY');
    } else {
      onProgress(`Git diff captured (${telemetry.gitDiff.length} bytes)`, 'TELEMETRY');
    }

    // 5b. Automated Test Execution (if configured)
    let testEvidence = null;
    if (testCmd) {
      onProgress(`Phase 3b: Running automated tests ("${testCmd}")...`, 'TEST');
      const testResult = await runProcess(
        process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
        process.platform === 'win32' ? ['/c', testCmd] : ['-c', testCmd],
        validatedWorkspace,
        { timeoutMs: timeouts.test || 120000 }
      );
      testEvidence = {
        command: testCmd,
        exitCode: testResult.code,
        passed: testResult.code === 0,
        durationMs: testResult.durationMs,
        output: (testResult.stdout + '\n' + testResult.stderr).trim()
      };
      logger.setPhase('automatedTests', testEvidence);
      onProgress(`Automated tests completed with exit code ${testResult.code} (${testEvidence.passed ? 'PASS' : 'FAIL'})`, 'TEST');
    }

    // 6. Phase 4: Independent Review by OpenAI Codex
    onProgress('Phase 4: Independent QA Review with OpenAI Codex...', 'REVIEW');
    const reviewResult = await reviewTask(
      planResult.taskPlan,
      telemetry.gitDiff,
      validatedWorkspace,
      { timeoutMs: timeouts.review, testEvidence }
    );

    const isApproved = Boolean(reviewResult.review && reviewResult.review.isApproved);
    const reviewStatus = reviewResult.review ? reviewResult.review.reviewStatus : 'FAILED';

    logger.setPhase('qaReview', {
      status: reviewStatus,
      isApproved,
      reviewVerdict: reviewResult.review ? reviewResult.review.qaVerdict : 'No verdict',
      criteriaEvaluations: reviewResult.review ? reviewResult.review.criteriaEvaluations : [],
      durationMs: reviewResult.rawResult.durationMs
    });

    const finalStatus = isApproved ? 'COMPLETED_SUCCESS' : (telemetry.hasDiff ? 'COMPLETED_REJECTED' : 'FAILED_NO_DIFF');
    logger.setStatus(finalStatus);

    onProgress(`QA Review Verdict: ${reviewStatus} (Approved: ${isApproved ? 'YES' : 'NO'})`, 'REVIEW');

    const logPath = logger.save();
    return {
      success: isApproved,
      status: finalStatus,
      orchestrationId: logger.orchestrationId,
      taskId: planResult.taskPlan.taskId,
      taskPlan: planResult.taskPlan,
      gitDiff: telemetry.gitDiff,
      testEvidence,
      review: reviewResult.review,
      logPath,
      loggerRecord: logger.getRecord()
    };
  } catch (err) {
    const errorStatus = err instanceof SecurityError ? 'BLOCKED_SECURITY_VIOLATION' : 'FAILED_EXECUTION';
    logger.setStatus(errorStatus);
    logger.setPhase('error', {
      name: err.name,
      message: err.message,
      code: err.code || 'UNKNOWN',
      stack: err.stack
    });
    const logPath = logger.save();
    return {
      success: false,
      status: errorStatus,
      error: err.message,
      errorCode: err.code,
      logPath,
      loggerRecord: logger.getRecord()
    };
  }
}

module.exports = {
  orchestrate
};
