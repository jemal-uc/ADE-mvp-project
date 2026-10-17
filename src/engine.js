/**
 * Shared Orchestration Engine Module (Phase 10.4)
 * Unified multi-agent coordination core serving both CLI and Web Dashboard.
 * Integrates SQLite persistence, state machine validation, dynamic agent registry,
 * process tree cancellation, analyst verification gate, and QA-controlled revision loops.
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
const { verifyTaskImplementation, VERIFICATION_VERDICTS } = require('./verification');
const {
  DEFAULT_PLANNING_TIMEOUT_MS,
  DEFAULT_WORKER_TIMEOUT_MS,
  DEFAULT_VERIFICATION_TIMEOUT_MS,
  DEFAULT_REVIEW_TIMEOUT_MS,
  MIN_WORKER_TIMEOUT_MS,
  MAX_WORKER_TIMEOUT_MS,
  DEFAULT_MAX_REVISIONS,
  MAX_ALLOWED_REVISIONS
} = require('./config');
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
    this.activeExecutions = new Map(); // taskId -> { activePid, cancelToken, startTime }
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

    const rawTimeouts = params.timeouts || {};
    const workerTimeout = rawTimeouts.worker !== undefined
      ? Math.min(Math.max(Number(rawTimeouts.worker), MIN_WORKER_TIMEOUT_MS), MAX_WORKER_TIMEOUT_MS)
      : DEFAULT_WORKER_TIMEOUT_MS;
    const planningTimeout = rawTimeouts.planning !== undefined
      ? Math.min(Math.max(Number(rawTimeouts.planning), 10000), 300000)
      : DEFAULT_PLANNING_TIMEOUT_MS;
    const reviewTimeout = rawTimeouts.review !== undefined
      ? Math.min(Math.max(Number(rawTimeouts.review), 10000), 300000)
      : DEFAULT_REVIEW_TIMEOUT_MS;
    const verificationTimeout = rawTimeouts.verification !== undefined
      ? Math.min(Math.max(Number(rawTimeouts.verification), 10000), 300000)
      : DEFAULT_VERIFICATION_TIMEOUT_MS;

    const validatedTimeouts = {
      ...rawTimeouts,
      worker: workerTimeout,
      planning: planningTimeout,
      review: reviewTimeout,
      verification: verificationTimeout
    };

    const maxRevisions = params.maxRevisions !== undefined
      ? Math.min(Math.max(Number(params.maxRevisions), 0), MAX_ALLOWED_REVISIONS)
      : DEFAULT_MAX_REVISIONS;

    return {
      taskPrompt: params.task.trim(),
      workspace: validatedWorkspace,
      roles,
      testCmd: params.testCmd ? String(params.testCmd).trim() : null,
      timeouts: validatedTimeouts,
      maxRevisions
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
      timeouts: validated.timeouts,
      maxRevisions: validated.maxRevisions,
      revisionCount: 0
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
   * Requests human review on a task and pauses further automated revisions.
   */
  requestHumanReview(taskId, reason = 'Human review requested by user.') {
    const task = getTask(taskId);
    if (!task) {
      const err = new Error(`Task "${taskId}" not found.`);
      err.statusCode = 404;
      throw err;
    }

    if (task.status === TASK_STATES.NEEDS_HUMAN_REVIEW) {
      return { success: true, taskId, status: task.status, alreadyInReview: true, message: 'Task is already in human review state.' };
    }

    if (isTerminalState(task.status)) {
      return {
        success: false,
        statusCode: 409,
        message: `Cannot request human review: Task "${taskId}" is already in terminal state "${task.status}".`
      };
    }

    // Stop active child process if running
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

    validateTransition(task.status, TASK_STATES.NEEDS_HUMAN_REVIEW);
    upsertTask({
      id: taskId,
      status: TASK_STATES.NEEDS_HUMAN_REVIEW,
      error: { code: 'NEEDS_HUMAN_REVIEW', message: reason }
    });

    addTaskEvent(taskId, TASK_STATES.NEEDS_HUMAN_REVIEW, reason);
    try {
      recordInterAgentEvent({
        taskId,
        eventType: EVENT_CLASSES.ESCALATION,
        senderAgentId: 'user',
        senderRole: 'user',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: `Human review requested: ${reason}`,
        payload: { reason, status: TASK_STATES.NEEDS_HUMAN_REVIEW },
        executionStage: TASK_STATES.NEEDS_HUMAN_REVIEW
      });
    } catch {}

    this.emit('taskNeedsHumanReview', { taskId, reason });
    return { success: true, taskId, status: TASK_STATES.NEEDS_HUMAN_REVIEW };
  }

  /**
   * Pauses revision cycles on a task.
   */
  pauseRevisions(taskId, reason = 'Revisions paused by user.') {
    return this.requestHumanReview(taskId, reason);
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
   * Executes a task through its defined multi-agent lifecycle with analyst verification & revision loop.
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
        if (rec && (rec.eventId || rec.id)) {
          lastEventId = rec.eventId || rec.id;
        }
        return rec;
      } catch (err) {
        return null;
      }
    };

    const logger = new AuditLogger(task.workspace, taskId);
    const timeouts = options.timeouts || task.timeouts || {};
    const roles = task.roles || this.registry.getRoles();
    const maxRevisions = options.maxRevisions !== undefined
      ? Number(options.maxRevisions)
      : (task.maxRevisions !== undefined ? Number(task.maxRevisions) : 2);

    const analystAgent = this.registry.getAgent(roles.analyst || 'codex');
    const workerAgent = this.registry.getAgent(roles.implementer || 'antigravity');
    const reviewerAgent = this.registry.getAgent(roles.reviewer || 'codex');

    try {
      // -------------------------------------------------------------
      // STAGE 1: PLANNING (Codex Analyst)
      // -------------------------------------------------------------
      validateTransition(task.status, TASK_STATES.PLANNING);
      upsertTask({ id: taskId, status: TASK_STATES.PLANNING, maxRevisions, revisionCount: 0 });
      emitEvent(TASK_STATES.PLANNING, `Planning task with analyst agent: ${analystAgent.name}...`);
      recordEvent({
        eventType: EVENT_TYPES.DELEGATION_REQUESTED,
        senderAgentId: 'orchestrator',
        senderRole: 'coordinator',
        recipientAgentId: analystAgent.id,
        recipientRole: 'analyst',
        message: `Coordinator delegated task analysis to ${analystAgent.name}`,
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
        recipientRole: 'coordinator',
        contractHash: contract.contractHash,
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
      // REVISION LOOP: IMPLEMENT -> VERIFY -> TEST -> REVIEW
      // -------------------------------------------------------------
      let revisionRound = 1;
      let isApproved = false;
      let lastVerification = null;
      let lastReview = null;
      let lastScope = null;
      let lastDiff = '';
      let lastTestEvidence = null;
      let terminalReason = null;
      let activeContract = contract;

      while (revisionRound <= maxRevisions + 1) {
        const currentRevisionCount = revisionRound - 1;
        upsertTask({ id: taskId, revisionCount: currentRevisionCount });

        // If revisionRound > 1, transition to REVISING first
        if (revisionRound > 1) {
          validateTransition(getTask(taskId).status, TASK_STATES.REVISING);
          upsertTask({ id: taskId, status: TASK_STATES.REVISING });
          emitEvent(TASK_STATES.REVISING, `Initiating revision round ${revisionRound} (Max revisions: ${maxRevisions})...`);

          const revisionFeedback = lastVerification?.decisionExplanation?.rationale ||
            lastReview?.qaVerdict ||
            'Implementation did not satisfy contract acceptance criteria.';

          recordEvent({
            eventType: EVENT_CLASSES.REVISION_REQUEST,
            senderAgentId: 'orchestrator',
            senderRole: 'coordinator',
            recipientAgentId: workerAgent.id,
            recipientRole: 'worker',
            revisionRound,
            contractHash: activeContract.contractHash,
            message: `Coordinator requested revision (Round ${revisionRound}/${maxRevisions + 1}): Addressing verification feedback.`,
            payload: {
              revisionRound,
              maxRevisions,
              feedback: revisionFeedback,
              unmetCriteria: lastVerification?.criteriaEvaluations?.filter(c => !c.satisfied) || lastReview?.criteriaEvaluations?.filter(c => !c.satisfied) || []
            },
            decisionExplanation: {
              summary: `Revision Round ${revisionRound} initiated`,
              rationale: revisionFeedback,
              evidence: lastVerification?.decisionExplanation?.evidence || [],
              confidenceScore: 0.95
            },
            executionStage: TASK_STATES.REVISING
          });
        }

        // Establish fresh baseline snapshot checkpoint before worker starts
        const baselineSnapshot = takeWorkspaceSnapshot(task.workspace);
        recordEvent({
          eventType: EVENT_CLASSES.SYSTEM_EVENT,
          senderAgentId: 'system',
          senderRole: 'system',
          recipientAgentId: 'all',
          recipientRole: 'all',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Workspace baseline snapshot checkpoint established for round ${revisionRound} (${baselineSnapshot.fileCount} files indexed)`,
          payload: { revisionRound, fileCount: baselineSnapshot.fileCount, timestamp: baselineSnapshot.timestamp },
          executionStage: TASK_STATES.IMPLEMENTING
        });

        // STAGE: IMPLEMENTING
        validateTransition(getTask(taskId).status, TASK_STATES.IMPLEMENTING);
        upsertTask({ id: taskId, status: TASK_STATES.IMPLEMENTING });
        emitEvent(TASK_STATES.IMPLEMENTING, `Executing code implementation with worker agent: ${workerAgent.name} (Round ${revisionRound})...`);

        recordEvent({
          eventType: revisionRound === 1 ? EVENT_TYPES.IMPLEMENTATION_REQUESTED : EVENT_CLASSES.DELEGATION,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: workerAgent.id,
          recipientRole: 'worker',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Coordinator delegated code implementation (Round ${revisionRound}) to ${workerAgent.name} (Target: ${activeContract.targetFiles.join(', ')})`,
          payload: {
            revisionRound,
            targetFile: activeContract.targetFiles[0],
            allowedModifications: activeContract.allowedModifications,
            instructions: activeContract.implementationInstructions
          },
          executionStage: TASK_STATES.IMPLEMENTING
        });

        // Derive concise revision feedback from previous round if in revision loop
        let revisionFeedback = null;
        if (revisionRound > 1) {
          if (lastReview && !lastReview.isApproved) {
            const unsatisfied = (lastReview.criteriaEvaluations || []).filter(c => !c.satisfied);
            revisionFeedback = `QA Reviewer Feedback: ${lastReview.qaVerdict || ''}` +
              (unsatisfied.length > 0 ? `\nUnsatisfied criteria:\n${unsatisfied.map(c => `- ${c.criterion}: ${c.evidence || 'Failed'}`).join('\n')}` : '');
          } else if (lastVerification && lastVerification.verdict !== VERIFICATION_VERDICTS.ALIGNED) {
            revisionFeedback = `Analyst Verification Feedback: ${lastVerification.decisionExplanation?.summary || ''}\nRationale: ${lastVerification.decisionExplanation?.rationale || ''}`;
          }
        }

        // Execute Worker with child process tracking
        const workerResult = await workerAgent.executeWork(
          planResult.taskPlan,
          task.workspace,
          validatedTargetFile,
          {
            timeoutMs: timeouts.worker,
            model: workerAgent.model,
            contract: activeContract,
            revisionRound,
            revisionFeedback,
            onSpawn: (proc) => {
              executionContext.activePid = proc.pid;
            }
          }
        );

        logger.setPhase(`workerImplementation_round_${revisionRound}`, workerResult);
        logger.setPhase('workerImplementation', workerResult);

        // Check for worker timeout or fatal execution failure
        if (workerResult.timedOut) {
          // Capture partial diff and telemetry before early exit
          const partialScope = evaluateScope(task.workspace, baselineSnapshot, activeContract);
          const partialDiff = generateComprehensiveDiff(task.workspace, partialScope);
          let partialArtifact = null;
          if (partialDiff && partialDiff.trim().length > 0) {
            try {
              partialArtifact = saveArtifact({
                taskId,
                artifactType: 'unverified_partial_diff',
                name: `partial-timeout-round-${revisionRound}.diff`,
                content: partialDiff,
                mimeType: 'text/x-diff'
              });
            } catch {}
          }

          validateTransition(TASK_STATES.IMPLEMENTING, TASK_STATES.TIMED_OUT);
          upsertTask({
            id: taskId,
            status: TASK_STATES.TIMED_OUT,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - executionContext.startTime,
            gitDiff: partialDiff,
            scope: partialScope,
            error: {
              code: 'WORKER_TIMEOUT',
              classification: workerResult.classification || 'TIMEOUT',
              message: `Worker timed out after ${workerResult.durationMs}ms in round ${revisionRound}. Partial unverified diff captured (${partialDiff.length} bytes).`,
              remediation: 'Worker exceeded allotted execution deadline. For complex assets (e.g. standalone HTML applications), configure an extended worker timeout (up to 600s) in task options.',
              partialDiffBytes: partialDiff ? partialDiff.length : 0,
              partialArtifactId: partialArtifact ? partialArtifact.id : null
            }
          });

          recordEvent({
            eventType: EVENT_CLASSES.ESCALATION,
            senderAgentId: 'system',
            senderRole: 'system',
            recipientAgentId: 'all',
            recipientRole: 'all',
            revisionRound,
            contractHash: activeContract.contractHash,
            message: `⚠️ Worker execution timed out after ${(workerResult.durationMs / 1000).toFixed(1)}s (Round ${revisionRound}). Captured partial diff (${partialDiff.length} bytes).`,
            payload: {
              classification: workerResult.classification || 'TIMEOUT',
              durationMs: workerResult.durationMs,
              partialDiffBytes: partialDiff.length,
              partialScopeValid: partialScope.valid,
              remediation: 'Worker exceeded allotted execution deadline. Configure an extended deadline in task options.'
            },
            decisionExplanation: {
              summary: 'Worker execution deadline exceeded',
              rationale: `Subprocess was terminated after reaching timeout of ${(timeouts.worker / 1000 || 180)}s. Subprocess tree killed cleanly.`,
              evidence: [
                `Elapsed time: ${workerResult.durationMs}ms`,
                `Exit classification: ${workerResult.classification || 'TIMEOUT'}`,
                `Partial diff preserved: ${partialDiff.length} bytes`
              ],
              confidenceScore: 1.0
            },
            artifactReferences: partialArtifact ? [partialArtifact] : null,
            executionStage: TASK_STATES.TIMED_OUT
          });

          emitEvent(TASK_STATES.TIMED_OUT, `Worker agent timed out after ${workerResult.durationMs}ms.`);
          logger.setStatus('TIMED_OUT');
          logger.save();
          this.activeExecutions.delete(taskId);
          return this.getTaskStatus(taskId);
        }

        // Record successful worker execution
        recordEvent({
          eventType: revisionRound === 1 ? EVENT_TYPES.IMPLEMENTATION_SUBMITTED : EVENT_CLASSES.IMPLEMENTATION_REPORT,
          senderAgentId: workerAgent.id,
          senderRole: 'worker',
          recipientAgentId: 'orchestrator',
          recipientRole: 'coordinator',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Worker ${workerAgent.name} finished code implementation (Round ${revisionRound}, Exit Code: ${workerResult.exitCode}, Duration: ${(workerResult.durationMs / 1000).toFixed(1)}s)`,
          payload: {
            revisionRound,
            exitCode: workerResult.exitCode,
            durationMs: workerResult.durationMs,
            timedOut: workerResult.timedOut,
            classification: workerResult.classification || 'STANDARD',
            stdoutPreview: workerResult.stdoutPreview
          },
          executionStage: TASK_STATES.IMPLEMENTING
        });

        recordEvent({
          eventType: EVENT_CLASSES.TOOL_ACTIVITY,
          senderAgentId: workerAgent.id,
          senderRole: 'worker',
          recipientAgentId: 'orchestrator',
          recipientRole: 'coordinator',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Tool activity: File editing applied to sandboxed target ${activeContract.targetFiles.join(', ')}`,
          payload: {
            targetFiles: activeContract.targetFiles,
            toolAction: 'file_edit',
            toolDetails: 'Tool activity: Applied file edits directly to target file within least-privilege sandbox.'
          },
          executionStage: TASK_STATES.IMPLEMENTING
        });

        emitEvent(
          TASK_STATES.IMPLEMENTING,
          `Worker ${workerAgent.name} finished (Exit Code: ${workerResult.exitCode}, Duration: ${(workerResult.durationMs / 1000).toFixed(1)}s)`
        );

        // Check for cancellation or human review request
        const currentTask = getTask(taskId);
        if (currentTask.status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);
        if (currentTask.status === TASK_STATES.NEEDS_HUMAN_REVIEW) {
          terminalReason = 'NEEDS_HUMAN_REVIEW';
          break;
        }

        // STAGE: SCOPE EVALUATION & COMPREHENSIVE DIFF
        emitEvent('TELEMETRY', 'Evaluating workspace scope and capturing change telemetry...');
        const scopeEvaluation = evaluateScope(task.workspace, baselineSnapshot, activeContract);
        const comprehensiveDiff = generateComprehensiveDiff(task.workspace, scopeEvaluation);
        lastScope = scopeEvaluation;
        lastDiff = comprehensiveDiff;

        upsertTask({
          id: taskId,
          gitDiff: comprehensiveDiff,
          scope: scopeEvaluation
        });

        const telemetryData = {
          hasDiff: comprehensiveDiff.length > 0,
          gitDiff: comprehensiveDiff,
          scopeEvaluation
        };
        logger.setPhase(`telemetry_round_${revisionRound}`, telemetryData);
        logger.setPhase('telemetry', telemetryData);

        let diffArtifact = null;
        if (comprehensiveDiff) {
          try {
            diffArtifact = saveArtifact({
              taskId,
              artifactType: 'diff',
              name: `changes-round-${revisionRound}.diff`,
              content: comprehensiveDiff,
              mimeType: 'text/x-diff'
            });
          } catch {}
        }

        recordEvent({
          eventType: scopeEvaluation.valid ? EVENT_CLASSES.SYSTEM_EVENT : EVENT_CLASSES.REVISION_REQUEST,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: 'all',
          recipientRole: 'all',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: scopeEvaluation.summary,
          payload: {
            revisionRound,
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

        // STAGE: AUTOMATED VERIFICATION / TESTING (TESTING)
        validateTransition(TASK_STATES.IMPLEMENTING, TASK_STATES.TESTING);
        upsertTask({ id: taskId, status: TASK_STATES.TESTING });
        emitEvent(TASK_STATES.TESTING, `Running automated verification / test strategy (Round ${revisionRound})...`);

        const testEvidence = await executeTestStrategy(task.workspace, activeContract, task.testCmd, {
          timeoutMs: timeouts.test || 120000
        });
        lastTestEvidence = testEvidence;

        upsertTask({ id: taskId, testResults: testEvidence });
        logger.setPhase(`automatedTests_round_${revisionRound}`, testEvidence);

        let testArtifact = null;
        if (testEvidence.output) {
          try {
            testArtifact = saveArtifact({
              taskId,
              artifactType: 'test_output',
              name: `test-evidence-round-${revisionRound}.log`,
              content: testEvidence.output,
              mimeType: 'text/plain'
            });
          } catch {}
        }

        recordEvent({
          eventType: EVENT_CLASSES.TEST_RESULT,
          senderAgentId: 'test_runner',
          senderRole: 'system',
          recipientAgentId: analystAgent.id,
          recipientRole: 'analyst',
          revisionRound,
          contractHash: activeContract.contractHash,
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
        // STAGE: ANALYST VERIFICATION GATE (VERIFYING)
        // -------------------------------------------------------------
        validateTransition(TASK_STATES.TESTING, TASK_STATES.VERIFYING);
        upsertTask({ id: taskId, status: TASK_STATES.VERIFYING });
        emitEvent(TASK_STATES.VERIFYING, `Analyst verification gate evaluating implementation against contract (Round ${revisionRound})...`);

        recordEvent({
          eventType: EVENT_CLASSES.DELEGATION,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: analystAgent.id,
          recipientRole: 'analyst',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Coordinator delegated verification gate check to ${analystAgent.name} (Round ${revisionRound})`,
          payload: {
            revisionRound,
            criteriaCount: activeContract.acceptanceCriteria.length,
            scopeValid: scopeEvaluation.valid,
            diffBytes: comprehensiveDiff.length,
            testStatus: testEvidence.status
          },
          executionStage: TASK_STATES.VERIFYING
        });

        const verificationResult = await analystAgent.executeVerification({
          plan: planResult.taskPlan,
          contract: activeContract,
          scopeEvaluation,
          gitDiff: comprehensiveDiff,
          testEvidence,
          workspacePath: task.workspace,
          options: {
            timeoutMs: timeouts.verification || timeouts.review,
            model: analystAgent.model
          }
        });

        let verification = verificationResult?.verification || {
          verdict: VERIFICATION_VERDICTS.MISMATCH,
          aligned: false
        };

        if (!verification.decisionExplanation) {
          verification.decisionExplanation = {
            summary: verification.summary || verification.verdict,
            rationale: verification.rationale || `Verdict: ${verification.verdict}`,
            evidence: verification.evidence || [],
            confidenceScore: verification.confidenceScore || 0.8
          };
        }

        lastVerification = verification;
        upsertTask({ id: taskId, analystVerification: verification });
        logger.setPhase(`analystVerification_round_${revisionRound}`, verification);

        let verificationArtifact = null;
        try {
          verificationArtifact = saveArtifact({
            taskId,
            artifactType: 'analyst_verification',
            name: `analyst-verification-round-${revisionRound}.json`,
            content: JSON.stringify(verification, null, 2),
            mimeType: 'application/json'
          });
        } catch {}

        const verificationSummary = verification.decisionExplanation?.summary || verification.verdict;

        recordEvent({
          eventType: EVENT_CLASSES.ANALYST_VERIFICATION,
          senderAgentId: analystAgent.id,
          senderRole: 'analyst',
          recipientAgentId: 'orchestrator',
          recipientRole: 'coordinator',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Analyst Verification Gate: Verdict ${verification.verdict} (${verificationSummary})`,
          payload: verification,
          decisionExplanation: verification.decisionExplanation,
          artifactReferences: verificationArtifact ? [verificationArtifact] : null,
          executionStage: TASK_STATES.VERIFYING
        });

        emitEvent(
          TASK_STATES.VERIFYING,
          `Analyst verification verdict: ${verification.verdict} (${verificationSummary})`,
          verification
        );

        // If Analyst verdict is NOT ALIGNED:
        if (verification.verdict !== VERIFICATION_VERDICTS.ALIGNED) {
          emitEvent(TASK_STATES.VERIFYING, `Analyst verification gate rejected implementation: ${verification.verdict}.`);

          if (revisionRound <= maxRevisions) {
            revisionRound++;
            continue; // Loop back for revision!
          } else {
            terminalReason = 'REVISION_LIMIT_EXCEEDED_ANALYST';
            break;
          }
        }

        // -------------------------------------------------------------
        // STAGE: QA REVIEW (REVIEWING)
        // -------------------------------------------------------------
        validateTransition(TASK_STATES.VERIFYING, TASK_STATES.REVIEWING);
        upsertTask({ id: taskId, status: TASK_STATES.REVIEWING });
        emitEvent(TASK_STATES.REVIEWING, `Submitting diff and test results to reviewer agent: ${reviewerAgent.name}...`);

        recordEvent({
          eventType: EVENT_TYPES.QA_REVIEW_REQUESTED,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: reviewerAgent.id,
          recipientRole: 'reviewer',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Coordinator requested independent QA review from ${reviewerAgent.name} (Round ${revisionRound})`,
          payload: {
            revisionRound,
            criteriaCount: activeContract.acceptanceCriteria.length,
            hasDiff: comprehensiveDiff.length > 0,
            scopeValid: scopeEvaluation.valid,
            testStatus: testEvidence.status,
            analystVerdict: verification.verdict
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
            contract: activeContract,
            scopeEvaluation,
            revisionFeedback
          }
        );

        lastReview = reviewResult.review;
        isApproved = Boolean(reviewResult.review && reviewResult.review.isApproved);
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

        const qaLogData = {
          status: reviewStatus,
          isApproved,
          agent: reviewerAgent.name,
          reviewVerdict: reviewResult.review ? reviewResult.review.qaVerdict : 'No verdict',
          criteriaEvaluations: reviewResult.review ? reviewResult.review.criteriaEvaluations : [],
          durationMs: reviewResult.rawResult?.durationMs || 0
        };
        logger.setPhase(`qaReview_round_${revisionRound}`, qaLogData);
        logger.setPhase('qaReview', qaLogData);

        recordEvent({
          eventType: EVENT_TYPES.QA_REVIEW_COMPLETED,
          senderAgentId: reviewerAgent.id,
          senderRole: 'reviewer',
          recipientAgentId: 'orchestrator',
          recipientRole: 'coordinator',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `QA review completed by ${reviewerAgent.name}: Verdict ${reviewStatus} (Approved: ${isApproved ? 'YES' : 'NO'})`,
          payload: reviewResult.review,
          decisionExplanation: {
            summary: `QA Review Verdict: ${reviewStatus}`,
            rationale: reviewResult.review?.qaVerdict || 'QA review complete.',
            evidence: reviewResult.review?.criteriaEvaluations?.map(c => `${c.criterion}: ${c.satisfied ? 'PASSED' : 'FAILED'}`) || [],
            confidenceScore: isApproved ? 0.95 : 0.9
          },
          executionStage: TASK_STATES.REVIEWING
        });

        emitEvent(
          TASK_STATES.REVIEWING,
          `Reviewer ${reviewerAgent.name} completed evaluation (Approved: ${isApproved ? 'YES' : 'NO'}, Verdict: ${reviewStatus})`,
          reviewResult.review
        );

        // Check for cancellation
        if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

        // If approved: Break out of revision loop!
        if (isApproved) {
          break;
        }

        // If not approved: Check revision budget
        if (revisionRound <= maxRevisions) {
          revisionRound++;
          continue; // Revision loop
        } else {
          terminalReason = 'REVISION_LIMIT_EXCEEDED_QA';
          break;
        }
      } // End of while revision loop

      // -------------------------------------------------------------
      // FINAL RESOLUTION
      // -------------------------------------------------------------
      const totalDurationMs = Date.now() - executionContext.startTime;
      const currentTaskStatus = getTask(taskId).status;

      if (isApproved) {
        validateTransition(currentTaskStatus, TASK_STATES.COMPLETED);
        logger.setStatus('COMPLETED_SUCCESS');
        const logPath = logger.save();

        upsertTask({
          id: taskId,
          status: TASK_STATES.COMPLETED,
          completedAt: new Date().toISOString(),
          durationMs: totalDurationMs,
          logPath,
          error: null
        });

        recordEvent({
          eventType: EVENT_CLASSES.TECHNICAL_APPROVAL,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: 'all',
          recipientRole: 'all',
          contractHash: activeContract.contractHash,
          message: 'Task completed successfully: Approved by QA verification and Analyst gate',
          payload: { isApproved: true, durationMs: totalDurationMs, revisionCount: revisionRound - 1 },
          decisionExplanation: {
            summary: 'Technical approval granted',
            rationale: 'All acceptance criteria and scope boundaries satisfied.',
            evidence: [`Revisions required: ${revisionRound - 1}`, `Duration: ${(totalDurationMs / 1000).toFixed(1)}s`],
            confidenceScore: 1.0
          },
          executionStage: TASK_STATES.COMPLETED
        });

        recordEvent({
          eventType: EVENT_TYPES.TASK_APPROVED,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: 'all',
          recipientRole: 'all',
          contractHash: activeContract.contractHash,
          message: 'Task approved and marked COMPLETED.',
          payload: { isApproved: true, status: TASK_STATES.COMPLETED },
          executionStage: TASK_STATES.COMPLETED
        });

        emitEvent(
          TASK_STATES.COMPLETED,
          `Task finished with status COMPLETED. (Duration: ${(totalDurationMs / 1000).toFixed(1)}s, Approved: YES)`
        );

        this.activeExecutions.delete(taskId);
        return this.getTaskStatus(taskId);
      }

      // If not approved: Determine terminal state
      let finalState = TASK_STATES.FAILED;
      let failureCode = 'QA_REJECTED';
      let failureMessage = lastReview?.qaVerdict || 'Implementation did not satisfy acceptance criteria.';

      if (terminalReason === 'NEEDS_HUMAN_REVIEW') {
        finalState = TASK_STATES.NEEDS_HUMAN_REVIEW;
        failureCode = 'NEEDS_HUMAN_REVIEW';
        failureMessage = 'Task held for human review.';
      } else if (terminalReason === 'REVISION_LIMIT_EXCEEDED_ANALYST' || terminalReason === 'REVISION_LIMIT_EXCEEDED_QA') {
        finalState = options.escalateToHumanReview !== false ? TASK_STATES.NEEDS_HUMAN_REVIEW : TASK_STATES.FAILED;
        failureCode = 'REVISION_LIMIT_EXCEEDED';
        failureMessage = `Revision limit reached (${maxRevisions} revisions exhausted) without approval.`;
      } else if (lastScope && !lastScope.valid) {
        failureCode = 'SCOPE_VIOLATION';
        failureMessage = lastScope.summary;
      } else if (lastTestEvidence && lastTestEvidence.status === TEST_STATUSES.TEST_FAILED) {
        failureCode = 'TEST_FAILURE';
      } else if (!lastDiff || lastDiff.length === 0) {
        failureCode = 'NO_DIFF_GENERATED';
      }

      validateTransition(currentTaskStatus, finalState);
      logger.setStatus(finalState === TASK_STATES.NEEDS_HUMAN_REVIEW ? 'ESCALATED_HUMAN_REVIEW' : 'FAILED');
      const logPath = logger.save();

      upsertTask({
        id: taskId,
        status: finalState,
        completedAt: new Date().toISOString(),
        durationMs: totalDurationMs,
        logPath,
        error: {
          code: failureCode,
          message: failureMessage
        }
      });

      if (finalState === TASK_STATES.NEEDS_HUMAN_REVIEW) {
        recordEvent({
          eventType: EVENT_CLASSES.ESCALATION,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: 'all',
          recipientRole: 'all',
          contractHash: activeContract.contractHash,
          message: `Task escalated: ${failureMessage}`,
          payload: { status: finalState, failureCode, revisionCount: revisionRound - 1 },
          decisionExplanation: {
            summary: 'Escalated to human review',
            rationale: failureMessage,
            evidence: [
              `Max revisions: ${maxRevisions}`,
              `Last analyst verdict: ${lastVerification?.verdict || 'N/A'}`
            ],
            confidenceScore: 0.95
          },
          executionStage: finalState
        });
      }

      recordEvent({
        eventType: EVENT_TYPES.TASK_REJECTED,
        senderAgentId: 'orchestrator',
        senderRole: 'coordinator',
        recipientAgentId: 'all',
        recipientRole: 'all',
        contractHash: activeContract.contractHash,
        message: `Task resolution: ${finalState} (${failureCode})`,
        payload: { isApproved: false, status: finalState, failureCode, durationMs: totalDurationMs },
        executionStage: finalState
      });

      emitEvent(
        finalState,
        `Task finished with status ${finalState}. (Duration: ${(totalDurationMs / 1000).toFixed(1)}s, Approved: NO)`
      );

      this.activeExecutions.delete(taskId);
      return this.getTaskStatus(taskId);

    } catch (err) {
      const isSecurity = err instanceof SecurityError;
      const errorStatus = isSecurity ? TASK_STATES.BLOCKED : TASK_STATES.FAILED;
      const isSpawnError = Boolean(
        err.message?.includes('ENAMETOOLONG') ||
        err.message?.includes('SPAWN_ERROR') ||
        err.message?.includes('command line length') ||
        err.code === 'SPAWN_ERROR'
      );
      const failureCode = err.code || (isSecurity ? 'SECURITY_VIOLATION' : (isSpawnError ? 'SPAWN_ERROR' : 'EXECUTION_ERROR'));

      recordEvent({
        eventType: EVENT_TYPES.ERROR_OCCURRED,
        senderAgentId: 'orchestrator',
        senderRole: 'coordinator',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: `Task execution failed: ${err.message}`,
        payload: { error: err.message, code: failureCode },
        executionStage: errorStatus
      });

      const totalDurationMs = Date.now() - executionContext.startTime;
      upsertTask({
        id: taskId,
        status: errorStatus,
        completedAt: new Date().toISOString(),
        durationMs: totalDurationMs,
        error: {
          code: failureCode,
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
