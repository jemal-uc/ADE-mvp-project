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
const { createContractFromPlan, TaskContractError } = require('./contract');
const { takeWorkspaceSnapshot, evaluateScope, generateComprehensiveDiff } = require('./scope');
const { executeTestStrategy, TEST_STATUSES } = require('./testing');
const {
  upsertTask,
  getTask,
  listTasks: dbListTasks,
  addTaskEvent,
  getTaskEvents
} = require('./db');
const { recordInterAgentEvent, EVENT_TYPES, EVENT_CLASSES } = require('./events');
const { saveArtifact } = require('./artifacts');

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
        senderAgentId: 'user',
        sourceAgent: 'user',
        senderRole: 'user',
        recipientAgentId: 'orchestrator',
        targetAgent: 'orchestrator',
        recipientRole: 'orchestrator',
        message: 'Task submitted by user to orchestrator',
        payload: { prompt: validated.taskPrompt, roles: validated.roles },
        executionStage: TASK_STATES.QUEUED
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
    try {
      recordInterAgentEvent({
        taskId,
        eventType: EVENT_CLASSES.SYSTEM_EVENT,
        senderAgentId: 'orchestrator',
        sourceAgent: 'orchestrator',
        senderRole: 'orchestrator',
        recipientAgentId: 'all',
        targetAgent: 'all',
        recipientRole: 'all',
        message: `Task cancelled by orchestrator: ${reason}`,
        payload: { reason, status: TASK_STATES.CANCELLED },
        executionStage: TASK_STATES.CANCELLED
      });
    } catch {}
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

    let lastEventId = null;
    const recordEvent = (params) => {
      try {
        const rec = recordInterAgentEvent({
          ...params,
          taskId,
          causationId: params.causationId || lastEventId,
          correlationId: taskId
        });
        if (rec && rec.eventId) {
          lastEventId = rec.eventId;
        }
        return rec;
      } catch (err) {
        return null;
      }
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
      recordEvent({
        eventType: EVENT_TYPES.DELEGATION_REQUESTED,
        senderAgentId: 'orchestrator',
        senderRole: 'orchestrator',
        recipientAgentId: analystAgent.id,
        recipientRole: 'analyst',
        message: `Orchestrator delegated task analysis to ${analystAgent.name}`,
        payload: { role: 'analyst', prompt: task.prompt },
        executionStage: TASK_STATES.PLANNING
      });

      const planResult = await analystAgent.executePlan(task.prompt, task.workspace, {
        timeoutMs: timeouts.planning,
        model: analystAgent.model
      });

      const validatedTargetFile = validateTargetPath(task.workspace, planResult.taskPlan.targetFile);

      // Phase 10.3.1: Enforce Immutable, Validated Task Contract
      const contract = createContractFromPlan(planResult.taskPlan, task.prompt, task.workspace);
      upsertTask({
        id: taskId,
        plan: planResult.taskPlan,
        contract
      });
      logger.setPhase('planning', {
        status: 'SUCCESS',
        agent: analystAgent.name,
        taskPlan: planResult.taskPlan,
        contract,
        validatedTargetFile
      });

      let planArtifact = null;
      try {
        planArtifact = saveArtifact({
          taskId,
          artifactType: 'plan',
          name: 'task-plan.json',
          content: JSON.stringify(planResult.taskPlan, null, 2),
          mimeType: 'application/json'
        });
      } catch {}

      let contractArtifact = null;
      try {
        contractArtifact = saveArtifact({
          taskId,
          artifactType: 'contract',
          name: 'task-contract.json',
          content: JSON.stringify(contract, null, 2),
          mimeType: 'application/json'
        });
      } catch {}

      recordEvent({
        eventType: EVENT_TYPES.PLAN_SUBMITTED,
        senderAgentId: analystAgent.id,
        senderRole: 'analyst',
        recipientAgentId: 'orchestrator',
        recipientRole: 'orchestrator',
        message: `Analyst submitted validated task contract (Hash: ${contract.contractHash.substring(0, 10)}..., Target: ${contract.targetFiles.join(', ')}, Criteria: ${contract.acceptanceCriteria.length})`,
        payload: { plan: planResult.taskPlan, contract },
        artifactReferences: [planArtifact, contractArtifact].filter(Boolean),
        executionStage: TASK_STATES.PLANNING
      });

      emitEvent(
        TASK_STATES.PLANNING,
        `Task plan generated by ${analystAgent.name} (Target: ${contract.targetFiles.join(', ')}, Criteria: ${contract.acceptanceCriteria.length})`,
        planResult.taskPlan
      );

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // -------------------------------------------------------------
      // STAGE 2: PRE-SNAPSHOT & IMPLEMENTING
      // -------------------------------------------------------------
      const baselineSnapshot = takeWorkspaceSnapshot(task.workspace);
      recordEvent({
        eventType: EVENT_CLASSES.SYSTEM_EVENT,
        senderAgentId: 'system',
        senderRole: 'system',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: `Pre-execution workspace baseline snapshot established (${baselineSnapshot.fileCount} files indexed)`,
        payload: { fileCount: baselineSnapshot.fileCount, timestamp: baselineSnapshot.timestamp },
        executionStage: TASK_STATES.IMPLEMENTING
      });

      validateTransition(TASK_STATES.PLANNING, TASK_STATES.IMPLEMENTING);
      upsertTask({ id: taskId, status: TASK_STATES.IMPLEMENTING });
      emitEvent(TASK_STATES.IMPLEMENTING, `Executing code implementation with worker agent: ${workerAgent.name}...`);
      recordEvent({
        eventType: EVENT_TYPES.IMPLEMENTATION_REQUESTED,
        senderAgentId: 'orchestrator',
        senderRole: 'orchestrator',
        recipientAgentId: workerAgent.id,
        recipientRole: 'implementer',
        message: `Orchestrator delegated code implementation to ${workerAgent.name} (Target: ${contract.targetFiles.join(', ')})`,
        payload: {
          targetFile: contract.targetFiles[0],
          allowedModifications: contract.allowedModifications,
          instructions: contract.implementationInstructions
        },
        executionStage: TASK_STATES.IMPLEMENTING
      });

      const workerResult = await workerAgent.executeWork(
        planResult.taskPlan,
        task.workspace,
        validatedTargetFile,
        {
          timeoutMs: timeouts.worker,
          model: workerAgent.model,
          contract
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

      recordEvent({
        eventType: EVENT_TYPES.IMPLEMENTATION_SUBMITTED,
        senderAgentId: workerAgent.id,
        senderRole: 'implementer',
        recipientAgentId: 'orchestrator',
        recipientRole: 'orchestrator',
        message: `Worker ${workerAgent.name} finished code implementation (Exit Code: ${workerResult.exitCode}, Duration: ${(workerResult.durationMs / 1000).toFixed(1)}s)`,
        payload: {
          exitCode: workerResult.exitCode,
          durationMs: workerResult.durationMs,
          timedOut: workerResult.timedOut,
          stdoutPreview: workerResult.stdoutPreview
        },
        executionStage: TASK_STATES.IMPLEMENTING
      });

      recordEvent({
        eventType: EVENT_CLASSES.TOOL_ACTIVITY,
        senderAgentId: workerAgent.id,
        senderRole: 'implementer',
        recipientAgentId: 'orchestrator',
        recipientRole: 'orchestrator',
        message: `Tool activity: File editing applied to sandboxed target ${contract.targetFiles.join(', ')}`,
        payload: {
          targetFiles: contract.targetFiles,
          toolAction: 'file_edit',
          toolDetails: 'Tool activity: Applied file edits directly to target file within least-privilege sandbox.'
        },
        executionStage: TASK_STATES.IMPLEMENTING
      });

      emitEvent(
        TASK_STATES.IMPLEMENTING,
        `Worker ${workerAgent.name} finished (Exit Code: ${workerResult.exitCode}, Duration: ${(workerResult.durationMs / 1000).toFixed(1)}s)`
      );

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // -------------------------------------------------------------
      // STAGE 3: SCOPE EVALUATION, COMPREHENSIVE DIFF & TESTING
      // -------------------------------------------------------------
      emitEvent('TELEMETRY', 'Evaluating workspace scope and capturing change telemetry...');
      const scopeEvaluation = evaluateScope(task.workspace, baselineSnapshot, contract);
      const comprehensiveDiff = generateComprehensiveDiff(task.workspace, scopeEvaluation);

      upsertTask({
        id: taskId,
        gitDiff: comprehensiveDiff,
        scope: scopeEvaluation
      });

      logger.setPhase('scopeEvaluation', scopeEvaluation);
      logger.setPhase('telemetry', {
        hasDiff: comprehensiveDiff.length > 0,
        gitDiff: comprehensiveDiff,
        scopeEvaluation
      });

      let diffArtifact = null;
      if (comprehensiveDiff) {
        try {
          diffArtifact = saveArtifact({
            taskId,
            artifactType: 'diff',
            name: 'changes.diff',
            content: comprehensiveDiff,
            mimeType: 'text/x-diff'
          });
        } catch {}
      }

      recordEvent({
        eventType: scopeEvaluation.valid ? EVENT_CLASSES.SYSTEM_EVENT : EVENT_CLASSES.REVISION_REQUEST,
        senderAgentId: 'orchestrator',
        senderRole: 'orchestrator',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: scopeEvaluation.summary,
        payload: {
          valid: scopeEvaluation.valid,
          violations: scopeEvaluation.violations,
          added: scopeEvaluation.changes.added,
          modified: scopeEvaluation.changes.modified,
          diffBytes: comprehensiveDiff.length
        },
        artifactReferences: diffArtifact ? [diffArtifact] : null,
        executionStage: 'SCOPE_CHECK'
      });

      if (comprehensiveDiff) {
        emitEvent('TELEMETRY', `Comprehensive diff captured (${comprehensiveDiff.length} bytes in modified/added files).`);
      } else {
        emitEvent('TELEMETRY', 'Warning: No file changes produced by worker implementation.');
      }

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // Automated Verification / Testing
      validateTransition(TASK_STATES.IMPLEMENTING, TASK_STATES.TESTING);
      upsertTask({ id: taskId, status: TASK_STATES.TESTING });
      emitEvent(TASK_STATES.TESTING, 'Running automated verification / test strategy...');

      const testEvidence = await executeTestStrategy(task.workspace, contract, task.testCmd, {
        timeoutMs: timeouts.test || 120000
      });

      upsertTask({ id: taskId, testResults: testEvidence });
      logger.setPhase('automatedTests', testEvidence);

      let testArtifact = null;
      if (testEvidence.output) {
        try {
          testArtifact = saveArtifact({
            taskId,
            artifactType: 'test_output',
            name: 'test-evidence.log',
            content: testEvidence.output,
            mimeType: 'text/plain'
          });
        } catch {}
      }

      recordEvent({
        eventType: EVENT_CLASSES.TEST_RESULT,
        senderAgentId: 'test_runner',
        senderRole: 'system',
        recipientAgentId: reviewerAgent.id,
        recipientRole: 'reviewer',
        message: `Automated verification (${testEvidence.strategy}): ${testEvidence.status} (Exit code: ${testEvidence.exitCode})`,
        payload: testEvidence,
        artifactReferences: testArtifact ? [testArtifact] : null,
        executionStage: TASK_STATES.TESTING
      });

      emitEvent(
        TASK_STATES.TESTING,
        `Automated verification finished: ${testEvidence.status} (Strategy: ${testEvidence.strategy})`,
        testEvidence
      );

      // Check for cancellation
      if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

      // -------------------------------------------------------------
      // STAGE 4: REVIEWING
      // -------------------------------------------------------------
      validateTransition(TASK_STATES.TESTING, TASK_STATES.REVIEWING);
      upsertTask({ id: taskId, status: TASK_STATES.REVIEWING });
      emitEvent(TASK_STATES.REVIEWING, `Submitting diff and test results to reviewer agent: ${reviewerAgent.name}...`);
      recordEvent({
        eventType: EVENT_TYPES.QA_REVIEW_REQUESTED,
        senderAgentId: 'orchestrator',
        senderRole: 'orchestrator',
        recipientAgentId: reviewerAgent.id,
        recipientRole: 'reviewer',
        message: `Orchestrator requested independent QA review from ${reviewerAgent.name}`,
        payload: {
          criteriaCount: contract.acceptanceCriteria.length,
          hasDiff: comprehensiveDiff.length > 0,
          scopeValid: scopeEvaluation.valid,
          testStatus: testEvidence.status
        },
        executionStage: TASK_STATES.REVIEWING
      });

      const reviewResult = await reviewerAgent.executeReview(
        planResult.taskPlan,
        comprehensiveDiff,
        task.workspace,
        {
          timeoutMs: timeouts.review,
          testEvidence,
          model: reviewerAgent.model,
          contract,
          scopeEvaluation
        }
      );

      let isApproved = Boolean(reviewResult.review && reviewResult.review.isApproved);
      let reviewStatus = reviewResult.review ? reviewResult.review.reviewStatus : 'FAILED';

      // Strict Orchestrator Scope Policy: If scope validation failed, override approval
      if (!scopeEvaluation.valid) {
        isApproved = false;
        reviewStatus = 'FAILED';
        if (reviewResult.review) {
          reviewResult.review.isApproved = false;
          reviewResult.review.reviewStatus = 'FAILED';
          reviewResult.review.qaVerdict = `[SCOPE VIOLATION] ${scopeEvaluation.violations.join('; ')}. ${reviewResult.review.qaVerdict || ''}`.trim();
        }
      }

      // Strict Orchestrator Test Policy: If tests explicitly ran and failed, override approval
      if (testEvidence && testEvidence.status === TEST_STATUSES.TEST_FAILED) {
        isApproved = false;
        reviewStatus = 'FAILED';
        if (reviewResult.review) {
          reviewResult.review.isApproved = false;
          reviewResult.review.reviewStatus = 'FAILED';
        }
      }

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
        durationMs: reviewResult.rawResult?.durationMs || 0
      });

      recordEvent({
        eventType: EVENT_TYPES.QA_REVIEW_COMPLETED,
        senderAgentId: reviewerAgent.id,
        senderRole: 'reviewer',
        recipientAgentId: 'orchestrator',
        recipientRole: 'orchestrator',
        message: `QA review completed by ${reviewerAgent.name}: Verdict ${reviewStatus} (Approved: ${isApproved ? 'YES' : 'NO'})`,
        payload: reviewResult.review,
        executionStage: TASK_STATES.REVIEWING
      });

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
      const legacyLoggerStatus = isApproved
        ? 'COMPLETED_SUCCESS'
        : (!scopeEvaluation.valid
            ? 'FAILED_SCOPE_VIOLATION'
            : (comprehensiveDiff.length > 0 ? 'COMPLETED_REJECTED' : 'FAILED_NO_DIFF'));
      logger.setStatus(legacyLoggerStatus);
      const logPath = logger.save();

      let failureCode = 'QA_REJECTED';
      if (!scopeEvaluation.valid) {
        failureCode = 'SCOPE_VIOLATION';
      } else if (testEvidence && testEvidence.status === TEST_STATUSES.TEST_FAILED) {
        failureCode = 'TEST_FAILURE';
      } else if (!comprehensiveDiff || comprehensiveDiff.length === 0) {
        failureCode = 'NO_DIFF_GENERATED';
      }

      upsertTask({
        id: taskId,
        status: finalState,
        completedAt: new Date().toISOString(),
        durationMs: totalDurationMs,
        logPath,
        error: isApproved ? null : {
          code: failureCode,
          message: reviewResult.review ? reviewResult.review.qaVerdict : (!scopeEvaluation.valid ? scopeEvaluation.summary : 'Implementation did not satisfy acceptance criteria.')
        }
      });

      recordEvent({
        eventType: isApproved ? EVENT_TYPES.TASK_APPROVED : EVENT_TYPES.TASK_REJECTED,
        senderAgentId: 'orchestrator',
        senderRole: 'orchestrator',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: isApproved
          ? `Task completed successfully: Approved by QA verification`
          : `Task rejected: Implementation failed acceptance or scope verification (${failureCode})`,
        payload: { isApproved, verdict: reviewStatus, status: finalState, failureCode, durationMs: totalDurationMs },
        executionStage: finalState
      });

      emitEvent(
        finalState,
        `Task finished with status ${finalState}. (Duration: ${(totalDurationMs / 1000).toFixed(1)}s, Approved: ${isApproved ? 'YES' : 'NO'})`
      );

      this.activeExecutions.delete(taskId);
      return this.getTaskStatus(taskId);

    } catch (err) {
      const isSecurity = err instanceof SecurityError;
      const errorStatus = isSecurity ? TASK_STATES.BLOCKED : TASK_STATES.FAILED;

      recordEvent({
        eventType: EVENT_TYPES.ERROR_OCCURRED,
        senderAgentId: 'orchestrator',
        senderRole: 'orchestrator',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: `Task execution failed: ${err.message}`,
        payload: { error: err.message, code: err.code || (isSecurity ? 'SECURITY_VIOLATION' : 'EXECUTION_ERROR') },
        executionStage: errorStatus
      });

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
