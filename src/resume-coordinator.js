/**
 * Resume Coordinator
 * Orchestrates two-phase resume previews, token verification, lock acquisition,
 * adaptive budget allocation, and resumed task execution dispatch.
 */

const path = require('path');
const {
  getTask,
  upsertTask,
  createExecutionAttempt,
  updateExecutionAttempt,
  createResumeConfirmationToken,
  verifyAndConsumeResumeConfirmationToken,
  getLatestTaskCheckpoint
} = require('./db');
const { defaultWorkspaceLockManager } = require('./workspace-lock');
const { defaultResumeEligibilityEvaluator, RESUME_ELIGIBILITY_STATUS } = require('./resume-evaluator');
const { deriveExecutionBudget } = require('./execution-budget');
const { recordInterAgentEvent } = require('./events');

class ResumeCoordinator {
  constructor(options = {}) {
    this.engine = options.engine || null;
    this.lockManager = options.lockManager || defaultWorkspaceLockManager;
    this.evaluator = options.evaluator || defaultResumeEligibilityEvaluator;
  }

  setEngine(engineInstance) {
    this.engine = engineInstance;
  }

  /**
   * Phase 1: Previews a resume operation and generates a single-use confirmation token.
   *
   * @param {string} taskId
   * @param {object} [options]
   * @returns {Promise<object>} Resume preview details and confirmation token
   */
  async previewResume(taskId, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      const err = new Error(`Task "${taskId}" not found.`);
      err.statusCode = 404;
      err.code = 'TASK_NOT_FOUND';
      throw err;
    }

    // Evaluate eligibility with automatic state reconciliation
    const evalResult = this.evaluator.evaluate(task, { ...options, reconcile: true });
    if (!evalResult.canResume && !options.force) {
      const err = new Error(
        `Task "${taskId}" cannot be resumed (${evalResult.eligibility}): ${evalResult.reasons.join('; ')}`
      );
      err.statusCode = 409;
      err.code = evalResult.eligibility;
      err.details = evalResult;
      throw err;
    }

    // Compute next attempt number
    const checkpoint = evalResult.latestCheckpoint || getLatestTaskCheckpoint(taskId);
    const budget = deriveExecutionBudget({
      projectIntelligence: task.projectIntelligence,
      userIntent: task.userIntent,
      taskPlan: task.plan,
      contract: task.contract,
      userOverrides: options.timeouts || {}
    });

    const tokenRecord = createResumeConfirmationToken({
      taskId,
      checkpointId: checkpoint?.id || 'CHK-INITIAL',
      projectRoot: evalResult.projectRoot,
      budgetPolicy: budget,
      ttlMs: options.ttlMs || 15 * 60 * 1000
    });

    const isRetryPlan = evalResult.recommendedStrategy === 'RETRY_FROM_VALIDATED_PLAN';
    const instructions = isRetryPlan
      ? 'Contract and plan are validated. Zero files were preserved on disk. Review the adaptive budget and confirm to retry implementation from the established plan.'
      : 'Please review the preserved deliverables and adaptive execution budget, then confirm resume to launch the Worker.';

    return {
      success: true,
      taskId,
      eligibility: evalResult.eligibility,
      checkpointId: checkpoint?.id || null,
      projectRoot: evalResult.projectRoot,
      recommendedStrategy: evalResult.recommendedStrategy,
      preservedDeliverables: evalResult.preservedDeliverables,
      pendingCriteria: evalResult.pendingCriteria,
      budget,
      confirmationToken: tokenRecord.token,
      confirmationExpiresAt: tokenRecord.expiresAt,
      instructions
    };
  }

  /**
   * Phase 2: Verifies single-use token and dispatches the resumed execution attempt.
   *
   * @param {string} taskId
   * @param {string} token Single-use confirmation token
   * @param {object} [options]
   * @returns {Promise<object>} Outcome
   */
  async confirmResume(taskId, token, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      const err = new Error(`Task "${taskId}" not found.`);
      err.statusCode = 404;
      err.code = 'TASK_NOT_FOUND';
      throw err;
    }

    // 1. Atomically consume single-use token (protects against double-click)
    const tokenData = verifyAndConsumeResumeConfirmationToken(token, taskId);

    // 2. Acquire exclusive workspace mutation lock
    this.lockManager.acquireMutationLock(tokenData.projectRoot, taskId, {
      resumeToken: token,
      resumedAt: Date.now()
    });

    // 3. Create new durable ExecutionAttempt
    const attempt = createExecutionAttempt({
      taskId,
      status: 'RESUMING',
      stage: 'IMPLEMENTING',
      agentId: 'antigravity',
      provider: 'Google Antigravity CLI',
      softDeadlineMs: tokenData.budgetPolicy?.workerSoftDeadlineMs,
      hardDeadlineMs: tokenData.budgetPolicy?.workerTimeoutMs
    });

    // 4. Update task state to RESUMING
    upsertTask({
      id: taskId,
      status: 'RESUMING',
      currentAttemptId: attempt.id
    });

    // 5. Record inter-agent event
    recordInterAgentEvent({
      taskId,
      eventType: 'RESUME_CONFIRMED',
      senderAgentId: 'orchestrator',
      senderRole: 'coordinator',
      recipientAgentId: 'antigravity',
      recipientRole: 'worker',
      message: `User confirmed execution resume (Attempt ${attempt.attemptNumber}). Resuming implementation with adaptive budget (${Math.round((tokenData.budgetPolicy?.workerTimeoutMs || 600000) / 1000)}s).`,
      payload: {
        attemptId: attempt.id,
        attemptNumber: attempt.attemptNumber,
        checkpointId: tokenData.checkpointId,
        budget: tokenData.budgetPolicy
      },
      executionStage: 'IMPLEMENTING'
    });

    // 6. Dispatch execution
    const dispatch = () => {
      if (this.engine && typeof this.engine.executeResumedTask === 'function') {
        return this.engine.executeResumedTask(taskId, attempt.id, {
          budget: tokenData.budgetPolicy,
          options
        });
      } else if (this.engine && typeof this.engine.executeTask === 'function') {
        return this.engine.executeTask(taskId, {
          timeouts: tokenData.budgetPolicy?.timeouts,
          attemptId: attempt.id
        });
      }
      return Promise.resolve(null);
    };

    if (options.async !== false) {
      setImmediate(() => {
        dispatch().catch((err) => {
          updateExecutionAttempt(attempt.id, {
            status: 'FAILED',
            timeoutReason: err.message
          });
          this.lockManager.releaseMutationLock(tokenData.projectRoot, taskId);
        });
      });

      return {
        success: true,
        taskId,
        attemptId: attempt.id,
        attemptNumber: attempt.attemptNumber,
        status: 'RESUMING',
        message: 'Resumed execution attempt launched successfully.'
      };
    } else {
      try {
        const completed = await dispatch();
        return {
          success: true,
          taskId,
          attemptId: attempt.id,
          attemptNumber: attempt.attemptNumber,
          status: completed?.status || 'COMPLETED',
          completed
        };
      } catch (err) {
        updateExecutionAttempt(attempt.id, {
          status: 'FAILED',
          timeoutReason: err.message
        });
        this.lockManager.releaseMutationLock(tokenData.projectRoot, taskId);
        throw err;
      }
    }
  }
}

const defaultResumeCoordinator = new ResumeCoordinator();

module.exports = {
  ResumeCoordinator,
  defaultResumeCoordinator
};
