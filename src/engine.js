/**
 * Shared Orchestration Engine Module
 * Unified multi-agent coordination core serving both CLI and Web Dashboard.
 * Integrates SQLite persistence, state machine validation, dynamic agent registry,
 * process cancellation, and real-time event broadcasting.
 */

const EventEmitter = require('events');
const path = require('path');
const { execSync } = require('child_process');

const { validateWorkspace, validateTargetPath, SecurityError } = require('./security');
const { runProcess } = require('./process');
const { captureGitTelemetry } = require('./telemetry');
const { AuditLogger } = require('./logger');
const { defaultRegistry } = require('./registry');
const { TASK_STATES, validateTransition, isTerminalState } = require('./state-machine');
const {
  upsertTask,
  getTask,
  listTasks: dbListTasks,
  addTaskEvent,
  getTaskEvents
} = require('./db');
const { recordInterAgentEvent, EVENT_TYPES } = require('./events');

class OrchestrationEngine extends EventEmitter {
  constructor(registry = defaultRegistry) {
    super();
    this.registry = registry;
    this.activeExecutions = new Map(); // taskId -> { procRef, cancelToken }
  }

  /**
   * Validates task parameters prior to submission.
   */
  validateTaskParams(params) {
    if (!params || typeof params !== 'object') {
      throw new Error('Task parameters must be an object.');
    }
    if (!params.task || typeof params.task !== 'string' || !params.task.trim()) {
      throw new Error('Task description is required.');
    }

    const validatedWorkspace = validateWorkspace(params.workspace);

    let roles = { ...this.registry.getRoles() };
    if (params.roles && typeof params.roles === 'object') {
      this.registry.validateRoleAssignments(params.roles);
      roles = { ...roles, ...params.roles };
    }

    return {
      taskPrompt: params.task.trim(),
      workspace: validatedWorkspace,
      roles,
      testCmd: params.testCmd ? String(params.testCmd).trim() : null,
      timeouts: params.timeouts || {}
    };
  }

  /**
   * Creates a new task and persists it in SQLite with state QUEUED.
   */
  createTask(params) {
    const validated = this.validateTaskParams(params);
    const taskId = params.taskId || `TASK-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    const taskRecord = {
      id: taskId,
      prompt: validated.taskPrompt,
      workspace: validated.workspace,
      testCmd: validated.testCmd,
      status: TASK_STATES.QUEUED,
      roles: validated.roles,
      timeouts: validated.timeouts
    };

    upsertTask(taskRecord);
    addTaskEvent(taskId, TASK_STATES.QUEUED, 'Task created and queued for execution.');
    try {
      recordInterAgentEvent({
        taskId,
        eventType: EVENT_TYPES.TASK_ASSIGNED,
        sourceAgent: 'user_or_system',
        targetAgent: 'orchestrator',
        payload: { prompt: validated.taskPrompt, roles: validated.roles }
      });
    } catch {}
    this.emit('taskCreated', { taskId, task: taskRecord });

    return getTask(taskId);
  }

  /**
   * Retrieves a task by ID with its execution event history.
   */
  getTaskStatus(taskId) {
    const task = getTask(taskId);
    if (!task) return null;
    const events = getTaskEvents(taskId);
    return {
      ...task,
      events
    };
  }

  /**
   * Lists tasks with optional filtering.
   */
  listTasks(filters = {}) {
    return dbListTasks(filters);
  }

  /**
   * Cancels a currently running task or queued task.
   */
  cancelTask(taskId, reason = 'Cancelled by user request.') {
    const task = getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    if (isTerminalState(task.status)) {
      return { success: false, message: `Task is already in terminal state: ${task.status}` };
    }

    // Terminate any active process tree
    const execution = this.activeExecutions.get(taskId);
    if (execution && execution.activePid) {
      try {
        if (process.platform === 'win32') {
          execSync(`taskkill /pid ${execution.activePid} /T /F`, { stdio: 'ignore' });
        } else {
          process.kill(-execution.activePid, 'SIGKILL');
        }
      } catch {}
    }

    validateTransition(task.status, TASK_STATES.CANCELLED);
    upsertTask({
      id: taskId,
      status: TASK_STATES.CANCELLED,
      completedAt: new Date().toISOString(),
      error: { code: 'TASK_CANCELLED', message: reason }
    });

    addTaskEvent(taskId, TASK_STATES.CANCELLED, reason);
    this.emit('taskCancelled', { taskId, reason });
    this.activeExecutions.delete(taskId);

    return { success: true, taskId, status: TASK_STATES.CANCELLED };
  }

  /**
   * Executes a task through its defined multi-agent lifecycle.
   */
  async executeTask(taskId, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    if (this.activeExecutions.has(taskId)) {
      throw new Error(`Task "${taskId}" is already actively running.`);
    }

    if (isTerminalState(task.status) && task.status !== TASK_STATES.QUEUED) {
      throw new Error(`Cannot execute task "${taskId}" in terminal state: ${task.status}`);
    }

    const executionContext = {
      taskId,
      activePid: null,
      startTime: Date.now()
    };
    this.activeExecutions.set(taskId, executionContext);

    const onProgress = options.onProgress || (() => {});
    const emitEvent = (stage, message, data = null) => {
      addTaskEvent(taskId, stage, message, data);
      onProgress(message, stage);
      this.emit('progress', { taskId, stage, message, data, timestamp: new Date().toISOString() });
    };

    const logger = new AuditLogger(task.workspace, taskId);
    const timeouts = options.timeouts || task.timeouts || {};
    const roles = task.roles || this.registry.getRoles();

    const analystAgent = this.registry.getAgent(roles.analyst || 'codex');
    const workerAgent = this.registry.getAgent(roles.implementer || 'antigravity');
    const reviewerAgent = this.registry.getAgent(roles.reviewer || 'codex');

    try {
      // -------------------------------------------------------------
      // STAGE 1: PLANNING
      // -------------------------------------------------------------
      validateTransition(task.status, TASK_STATES.PLANNING);
      upsertTask({ id: taskId, status: TASK_STATES.PLANNING });
      emitEvent(TASK_STATES.PLANNING, `Planning task with analyst agent: ${analystAgent.name}...`);
      try {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_TYPES.DELEGATION_REQUESTED,
          sourceAgent: 'orchestrator',
          targetAgent: analystAgent.id,
          payload: { role: 'analyst', prompt: task.prompt }
        });
      } catch {}

      const planResult = await analystAgent.executePlan(task.prompt, task.workspace, {
        timeoutMs: timeouts.planning,
        model: analystAgent.model
      });

      const validatedTargetFile = validateTargetPath(task.workspace, planResult.taskPlan.targetFile);
      upsertTask({
        id: taskId,
        plan: planResult.taskPlan
      });
      logger.setPhase('planning', {
        status: 'SUCCESS',
        agent: analystAgent.name,
        taskPlan: planResult.taskPlan,
        validatedTargetFile
      });
      try {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_TYPES.PLAN_SUBMITTED,
          sourceAgent: analystAgent.id,
          targetAgent: 'orchestrator',
          payload: planResult.taskPlan
        });
      } catch {}
      emitEvent(
        TASK_STATES.PLANNING,
        `Task plan generated by ${analystAgent.name} (Target: ${planResult.taskPlan.targetFile}, Criteria: ${planResult.taskPlan.acceptanceCriteria.length})`,
        planResult.taskPlan
      );

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // -------------------------------------------------------------
      // STAGE 2: IMPLEMENTING
      // -------------------------------------------------------------
      validateTransition(TASK_STATES.PLANNING, TASK_STATES.IMPLEMENTING);
      upsertTask({ id: taskId, status: TASK_STATES.IMPLEMENTING });
      emitEvent(TASK_STATES.IMPLEMENTING, `Executing code implementation with worker agent: ${workerAgent.name}...`);
      try {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_TYPES.IMPLEMENTATION_REQUESTED,
          sourceAgent: 'orchestrator',
          targetAgent: workerAgent.id,
          payload: {
            targetFile: planResult.taskPlan.targetFile,
            instructions: planResult.taskPlan.implementationInstructions
          }
        });
      } catch {}

      const workerResult = await workerAgent.executeWork(
        planResult.taskPlan,
        task.workspace,
        validatedTargetFile,
        {
          timeoutMs: timeouts.worker,
          model: workerAgent.model
        }
      );

      logger.setPhase('workerImplementation', workerResult);

      if (workerResult.timedOut) {
        validateTransition(TASK_STATES.IMPLEMENTING, TASK_STATES.TIMED_OUT);
        upsertTask({
          id: taskId,
          status: TASK_STATES.TIMED_OUT,
          completedAt: new Date().toISOString(),
          durationMs: Date.now() - executionContext.startTime,
          error: { code: 'WORKER_TIMEOUT', message: `Worker timed out after ${workerResult.durationMs}ms.` }
        });
        emitEvent(TASK_STATES.TIMED_OUT, `Worker agent timed out after ${workerResult.durationMs}ms.`);
        this.activeExecutions.delete(taskId);
        return this.getTaskStatus(taskId);
      }

      try {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_TYPES.IMPLEMENTATION_SUBMITTED,
          sourceAgent: workerAgent.id,
          targetAgent: 'orchestrator',
          payload: { exitCode: workerResult.exitCode, durationMs: workerResult.durationMs }
        });
      } catch {}

      emitEvent(
        TASK_STATES.IMPLEMENTING,
        `Worker ${workerAgent.name} finished (Exit Code: ${workerResult.exitCode}, Duration: ${(workerResult.durationMs / 1000).toFixed(1)}s)`
      );

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // -------------------------------------------------------------
      // STAGE 3: TELEMETRY & OPTIONAL TESTING
      // -------------------------------------------------------------
      emitEvent('TELEMETRY', 'Capturing local Git diff and change telemetry...');
      const telemetry = captureGitTelemetry(task.workspace);
      logger.setPhase('telemetry', telemetry);
      upsertTask({ id: taskId, gitDiff: telemetry.gitDiff });

      if (telemetry.hasDiff) {
        emitEvent('TELEMETRY', `Git diff captured (${telemetry.gitDiff.length} bytes).`);
      } else {
        emitEvent('TELEMETRY', 'Warning: No Git diff produced by worker implementation.');
      }

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      let testEvidence = null;
      if (task.testCmd) {
        validateTransition(TASK_STATES.IMPLEMENTING, TASK_STATES.TESTING);
        upsertTask({ id: taskId, status: TASK_STATES.TESTING });
        emitEvent(TASK_STATES.TESTING, `Running automated tests: "${task.testCmd}"...`);

        const testResult = await runProcess(
          process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
          process.platform === 'win32' ? ['/c', task.testCmd] : ['-c', task.testCmd],
          task.workspace,
          { timeoutMs: timeouts.test || 120000 }
        );

        testEvidence = {
          command: task.testCmd,
          exitCode: testResult.code,
          passed: testResult.code === 0,
          durationMs: testResult.durationMs,
          output: (testResult.stdout + '\n' + testResult.stderr).trim()
        };

        upsertTask({ id: taskId, testResults: testEvidence });
        logger.setPhase('automatedTests', testEvidence);
        emitEvent(
          TASK_STATES.TESTING,
          `Automated tests finished with exit code ${testResult.code} (${testEvidence.passed ? 'PASSED' : 'FAILED'})`,
          testEvidence
        );
      }

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // -------------------------------------------------------------
      // STAGE 4: REVIEWING
      // -------------------------------------------------------------
      const preReviewState = task.testCmd ? TASK_STATES.TESTING : TASK_STATES.IMPLEMENTING;
      validateTransition(preReviewState, TASK_STATES.REVIEWING);
      upsertTask({ id: taskId, status: TASK_STATES.REVIEWING });
      emitEvent(TASK_STATES.REVIEWING, `Submitting diff and test results to reviewer agent: ${reviewerAgent.name}...`);
      try {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_TYPES.QA_REVIEW_REQUESTED,
          sourceAgent: 'orchestrator',
          targetAgent: reviewerAgent.id,
          payload: { criteriaCount: planResult.taskPlan.acceptanceCriteria.length, hasDiff: telemetry.hasDiff }
        });
      } catch {}

      const reviewResult = await reviewerAgent.executeReview(
        planResult.taskPlan,
        telemetry.gitDiff,
        task.workspace,
        {
          timeoutMs: timeouts.review,
          testEvidence,
          model: reviewerAgent.model
        }
      );

      const isApproved = Boolean(reviewResult.review && reviewResult.review.isApproved);
      const reviewStatus = reviewResult.review ? reviewResult.review.reviewStatus : 'FAILED';

      upsertTask({
        id: taskId,
        review: reviewResult.review
      });

      logger.setPhase('qaReview', {
        status: reviewStatus,
        isApproved,
        agent: reviewerAgent.name,
        reviewVerdict: reviewResult.review ? reviewResult.review.qaVerdict : 'No verdict',
        criteriaEvaluations: reviewResult.review ? reviewResult.review.criteriaEvaluations : [],
        durationMs: reviewResult.rawResult.durationMs
      });

      try {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_TYPES.QA_REVIEW_COMPLETED,
          sourceAgent: reviewerAgent.id,
          targetAgent: 'orchestrator',
          payload: reviewResult.review
        });
      } catch {}

      emitEvent(
        TASK_STATES.REVIEWING,
        `Reviewer ${reviewerAgent.name} completed evaluation (Approved: ${isApproved ? 'YES' : 'NO'}, Verdict: ${reviewStatus})`,
        reviewResult.review
      );

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // -------------------------------------------------------------
      // STAGE 5: FINAL RESOLUTION
      // -------------------------------------------------------------
      const finalState = isApproved ? TASK_STATES.COMPLETED : TASK_STATES.FAILED;
      validateTransition(TASK_STATES.REVIEWING, finalState);

      const totalDurationMs = Date.now() - executionContext.startTime;
      logger.setStatus(isApproved ? 'COMPLETED_SUCCESS' : (telemetry.hasDiff ? 'COMPLETED_REJECTED' : 'FAILED_NO_DIFF'));
      const logPath = logger.save();

      upsertTask({
        id: taskId,
        status: finalState,
        completedAt: new Date().toISOString(),
        durationMs: totalDurationMs,
        logPath,
        error: isApproved ? null : {
          code: telemetry.hasDiff ? 'QA_REJECTED' : 'NO_DIFF_GENERATED',
          message: reviewResult.review ? reviewResult.review.qaVerdict : 'Implementation did not satisfy acceptance criteria.'
        }
      });

      try {
        recordInterAgentEvent({
          taskId,
          eventType: isApproved ? EVENT_TYPES.TASK_APPROVED : EVENT_TYPES.TASK_REJECTED,
          sourceAgent: 'orchestrator',
          targetAgent: 'all',
          payload: { isApproved, verdict: reviewStatus }
        });
      } catch {}

      emitEvent(
        finalState,
        `Task finished with status ${finalState}. (Duration: ${(totalDurationMs / 1000).toFixed(1)}s, Approved: ${isApproved ? 'YES' : 'NO'})`
      );

      this.activeExecutions.delete(taskId);
      return this.getTaskStatus(taskId);

    } catch (err) {
      const isSecurity = err instanceof SecurityError;
      const errorStatus = isSecurity ? TASK_STATES.BLOCKED : TASK_STATES.FAILED;

      try {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_TYPES.ERROR_OCCURRED,
          sourceAgent: 'orchestrator',
          targetAgent: 'all',
          payload: { error: err.message, code: err.code }
        });
      } catch {}

      const totalDurationMs = Date.now() - executionContext.startTime;
      upsertTask({
        id: taskId,
        status: errorStatus,
        completedAt: new Date().toISOString(),
        durationMs: totalDurationMs,
        error: {
          code: err.code || (isSecurity ? 'SECURITY_VIOLATION' : 'EXECUTION_ERROR'),
          name: err.name,
          message: err.message,
          stack: err.stack
        }
      });

      emitEvent(errorStatus, `Task execution failed: ${err.message}`, { error: err.message, code: err.code });
      this.activeExecutions.delete(taskId);
      return this.getTaskStatus(taskId);
    }
  }

  getAgentRegistry() {
    return this.registry;
  }

  async updateAgentRoles(newRoles) {
    this.registry.validateRoleAssignments(newRoles);
    for (const [role, agentId] of Object.entries(newRoles)) {
      await this.registry.setRole(role, agentId);
    }
    return this.registry.getRoles();
  }
}

// Singleton Engine Instance
const engine = new OrchestrationEngine();

module.exports = {
  OrchestrationEngine,
  engine
};
