/**
 * Main Orchestration Pipeline Coordinator
 * Backward-compatible wrapper delegating to the unified Orchestration Engine.
 */

const { engine } = require('./engine');
const { TASK_STATES } = require('./state-machine');
const { SecurityError } = require('./security');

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

  try {
    const taskRecord = engine.createTask({
      task,
      workspace,
      testCmd,
      timeouts
    });

    const result = await engine.executeTask(taskRecord.id, {
      timeouts,
      onProgress
    });

    const isApproved = Boolean(result.review && result.review.isApproved);
    let legacyStatus = 'COMPLETED_SUCCESS';
    if (result.status === TASK_STATES.COMPLETED) {
      legacyStatus = 'COMPLETED_SUCCESS';
    } else if (result.status === TASK_STATES.TIMED_OUT) {
      legacyStatus = 'FAILED_WORKER_TIMEOUT';
    } else if (result.status === TASK_STATES.BLOCKED) {
      legacyStatus = 'BLOCKED_SECURITY_VIOLATION';
    } else if (result.status === TASK_STATES.FAILED) {
      legacyStatus = (result.gitDiff && result.gitDiff.length > 0) ? 'COMPLETED_REJECTED' : 'FAILED_NO_DIFF';
    } else if (result.status === TASK_STATES.CANCELLED) {
      legacyStatus = 'TASK_CANCELLED';
    }

    return {
      success: isApproved && result.status === TASK_STATES.COMPLETED,
      status: legacyStatus,
      orchestrationId: result.id,
      taskId: result.id,
      taskPlan: result.plan,
      gitDiff: result.gitDiff,
      testEvidence: result.testResults,
      review: result.review,
      logPath: result.logPath,
      loggerRecord: result
    };
  } catch (err) {
    const errorStatus = err instanceof SecurityError ? 'BLOCKED_SECURITY_VIOLATION' : 'FAILED_EXECUTION';
    return {
      success: false,
      status: errorStatus,
      error: err.message,
      errorCode: err.code || 'UNKNOWN',
      logPath: null,
      loggerRecord: null
    };
  }
}

module.exports = {
  orchestrate
};
