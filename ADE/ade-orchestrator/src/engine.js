/**
 * Shared Orchestration Engine Module (Phase 10.4)
 * Unified multi-agent coordination core serving both CLI and Web Dashboard.
 * Integrates SQLite persistence, state machine validation, dynamic agent registry,
 * process tree cancellation, analyst verification gate, and QA-controlled revision loops.
 */

const fs = require('fs');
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
const { executeTestStrategy, TEST_STATUSES, createValidationRecord, VALIDATION_STATUSES } = require('./testing');
const { verifyTaskImplementation, VERIFICATION_VERDICTS } = require('./verification');
const { EvidenceManifest, FAILURE_CATEGORIES } = require('./evidence-manifest');
const { detectProjectIntelligence } = require('./project-intelligence');
const { defaultValidationRouter, ArtifactManifest } = require('./validation');
const { CapabilityRouter, defaultCapabilityRouter } = require('./routing');
const { createUserIntent, validatePlanAgainstIntent, DELIVERABLE_TYPES } = require('./intent');
const { resolveProjectRoots, prepareProjectDirectory, isPathInsideProject } = require('./project-isolation');
const { preflightWorkerCheck } = require('./worker');
const { defaultWorkspaceLockManager } = require('./workspace-lock');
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
  countTasks: dbCountTasks,
  addTaskEvent,
  getTaskEvents,
  createExecutionAttempt,
  updateExecutionAttempt,
  getExecutionAttempt,
  getLatestTaskCheckpoint
} = require('./db');
const { recordInterAgentEvent, EVENT_TYPES, EVENT_CLASSES } = require('./events');
const { saveArtifact } = require('./artifacts');
const { deriveExecutionBudget } = require('./execution-budget');
const { saveExecutionCheckpoint, captureWorkspaceSnapshot } = require('./checkpoint-service');
const { defaultResumeEligibilityEvaluator } = require('./resume-evaluator');
const { defaultResumeCoordinator } = require('./resume-coordinator');
const { defaultCompletionGateEvaluator } = require('./completion-gate');
const { createValidationResult } = require('./validation/result-model');
const { insertValidationRun } = require('./db');
const MilestoneCoordinator = require('./milestones/coordinator');
const AutonomousRecoveryCoordinator = require('./recovery/autonomous-coordinator');

class ProviderPreflightError extends Error {
  constructor(message, providerId, code, details) {
    super(message);
    this.name = 'ProviderPreflightError';
    this.providerId = providerId;
    this.code = code;
    this.details = details;
  }
}

async function runProviderPreflight(providers = ['codex', 'antigravity'], resolver = null) {
  const { defaultProviderResolver, PROVIDER_FAILURES } = require('./provider-resolver');
  const activeResolver = resolver || defaultProviderResolver;
  const results = {};

  for (const pId of providers) {
    const res = await activeResolver.resolve(pId);
    results[pId] = res;
    if (!res.ok) {
      const errCode = res.failureCode || PROVIDER_FAILURES.PROVIDER_EXECUTABLE_NOT_FOUND;
      const providerName = pId === 'codex' ? 'OpenAI Codex CLI' : pId === 'antigravity' ? 'Google Antigravity CLI' : pId;
      const errMsg = `Provider Preflight Check Failed [${errCode}]: Mandatory CLI provider ${providerName} is unavailable: ${res.error}`;
      throw new ProviderPreflightError(errMsg, pId, errCode, { [pId]: res });
    }
  }

  return { ok: true, results };
}

class OrchestrationEngine extends EventEmitter {
  constructor(registry = defaultRegistry, lockManager = defaultWorkspaceLockManager) {
    super();
    this.registry = registry;
    this.lockManager = lockManager;
    this.capabilityRouter = new CapabilityRouter(this.registry);
    this.activeExecutions = new Map(); // taskId -> { activePid, cancelToken, startTime }
    this.resumeCoordinator = defaultResumeCoordinator;
    this.resumeCoordinator.setEngine(this);
    this.milestoneCoordinator = MilestoneCoordinator;
    this.recoveryCoordinator = new AutonomousRecoveryCoordinator({
      resumeCoordinator: this.resumeCoordinator,
      engine: this
    });
  }

  _finishExecution(taskId, projectRoot) {
    if (projectRoot) {
      try {
        this.lockManager.releaseMutationLock(projectRoot, taskId);
      } catch {}
    }
    this.lockManager.releaseAllByTaskId(taskId);
    this.activeExecutions.delete(taskId);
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

    const userIntent = params.userIntent || createUserIntent(validated.taskPrompt, {
      workspace: validated.workspace
    });
    const projectRoots = params.projectRoots || resolveProjectRoots(validated.workspace, validated.taskPrompt);

    let projectIntelligence = params.projectIntelligence || null;
    if (!projectIntelligence) {
      try {
        projectIntelligence = detectProjectIntelligence(validated.workspace, {
          intent: userIntent,
          projectRoot: projectRoots.projectRoot
        });
      } catch {}
    }

    const taskRecord = {
      id: taskId,
      prompt: validated.taskPrompt,
      workspace: validated.workspace,
      testCmd: validated.testCmd,
      status: TASK_STATES.QUEUED,
      roles: validated.roles,
      timeouts: validated.timeouts,
      maxRevisions: validated.maxRevisions,
      revisionCount: 0,
      userIntent,
      projectRoots,
      projectIntelligence,
      parentTaskId: params.parentTaskId || null,
      continuationId: params.continuationId || null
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

      if (projectIntelligence) {
        recordInterAgentEvent({
          taskId,
          eventType: EVENT_CLASSES.PROJECT_INTELLIGENCE,
          senderAgentId: 'system',
          senderRole: 'system',
          recipientAgentId: 'all',
          recipientRole: 'all',
          message: `Project Intelligence detected profile "${projectIntelligence.profileName}" (${projectIntelligence.profileId}) for platform "${projectIntelligence.platform}". Compatible: ${projectIntelligence.toolchainStatus.isCompatible ? 'YES' : 'NO'}`,
          payload: projectIntelligence,
          executionStage: TASK_STATES.QUEUED
        });
      }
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
   * Counts tasks matching optional filters.
   */
  countTasks(filters = {}) {
    return dbCountTasks(filters);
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
    this.lockManager.releaseAllByTaskId(taskId);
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

    const isResumedExecution = Boolean(options.isResumed || task.status === TASK_STATES.RESUMING);
    if (!isResumedExecution && isTerminalState(task.status) && task.status !== TASK_STATES.QUEUED) {
      throw new Error(`Cannot execute task "${taskId}" in terminal state: ${task.status}`);
    }

    const executionContext = {
      taskId,
      activePid: null,
      startTime: Date.now()
    };
    this.activeExecutions.set(taskId, executionContext);

    // Phase 10.12.2: Monotonic Cumulative Execution Budget Timers
    let cumulativeWallClockMs = task.totalWallClockMs || task.durationMs || 0;
    let cumulativeWorkerMs = task.totalWorkerTimeMs || 0;
    let cumulativePlanningMs = task.totalPlanningTimeMs || 0;
    let cumulativeValidationMs = task.totalValidationTimeMs || 0;
    const taskExecutionStartTime = Date.now();

    const getCumulativeMetrics = (extra = {}) => {
      const elapsedWallClock = Date.now() - taskExecutionStartTime;
      return {
        totalWallClockMs: cumulativeWallClockMs + elapsedWallClock,
        totalWorkerTimeMs: cumulativeWorkerMs,
        totalPlanningTimeMs: cumulativePlanningMs,
        totalValidationTimeMs: cumulativeValidationMs,
        durationMs: cumulativeWallClockMs + elapsedWallClock,
        ...extra
      };
    };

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

    // Phase 10.6, 10.8 & 10.9: Project Intelligence, Isolation, and User Intent
    let userIntent = task.userIntent || createUserIntent(task.prompt, { workspace: task.workspace });
    let projectRoots = task.projectRoots || resolveProjectRoots(task.workspace, task.prompt);
    prepareProjectDirectory(projectRoots.projectRoot);

    // Phase 10.10: Exclusive Workspace Mutation Lock
    try {
      this.lockManager.acquireMutationLock(projectRoots.projectRoot, taskId, {
        taskPrompt: task.prompt,
        parentTaskId: task.parentTaskId,
        continuationId: task.continuationId,
        isResumed: isResumedExecution
      });
    } catch (err) {
      const activeLock = this.lockManager.getLock(projectRoots.projectRoot);
      if (!activeLock || activeLock.taskId !== taskId) {
        throw err;
      }
    }

    let projectIntelligence = task.projectIntelligence;
    if (!projectIntelligence) {
      try {
        projectIntelligence = detectProjectIntelligence(task.workspace, {
          intent: userIntent,
          projectRoot: projectRoots.projectRoot
        });
        upsertTask({ id: taskId, projectIntelligence, userIntent, projectRoots });
      } catch {}
    }

    const requestedRoles = task.roles || this.registry.getRoles();
    const router = this.capabilityRouter || new CapabilityRouter(this.registry);
    const routed = router.routeTask({
      profileId: projectIntelligence?.profileId || 'generic-polyglot',
      platform: projectIntelligence?.platform || null,
      requestedRoles
    });
    const roles = routed.roles;

    const maxRevisions = options.maxRevisions !== undefined
      ? Number(options.maxRevisions)
      : (task.maxRevisions !== undefined ? Number(task.maxRevisions) : 2);

    const analystAgent = this.registry.getAgent(roles.analyst || 'codex');
    const workerAgent = this.registry.getAgent(roles.implementer || 'antigravity');
    const reviewerAgent = this.registry.getAgent(roles.reviewer || 'codex');

    // Phase 10.11: Derive Adaptive Execution Budget & Create Durable ExecutionAttempt
    const budgetPolicy = deriveExecutionBudget({
      projectIntelligence,
      userIntent,
      taskPlan: task.plan,
      contract: task.contract,
      userOverrides: timeouts
    });

    let attempt = options.attemptId ? getExecutionAttempt(options.attemptId) : null;
    if (!attempt) {
      attempt = createExecutionAttempt({
        taskId,
        status: 'RUNNING',
        stage: isResumedExecution ? TASK_STATES.IMPLEMENTING : 'PLANNING',
        agentId: isResumedExecution ? workerAgent.id : analystAgent.id,
        provider: isResumedExecution ? workerAgent.provider : analystAgent.provider,
        softDeadlineMs: budgetPolicy.workerSoftDeadlineMs,
        hardDeadlineMs: budgetPolicy.workerTimeoutMs
      });
    } else {
      updateExecutionAttempt(attempt.id, {
        status: 'RUNNING',
        stage: isResumedExecution ? TASK_STATES.IMPLEMENTING : 'PLANNING',
        startedAt: new Date().toISOString()
      });
    }

    try {
      // -------------------------------------------------------------
      // PREFLIGHT: Mandatory Provider Preflight Check (Phase 10.11.1)
      // -------------------------------------------------------------
      try {
        await runProviderPreflight(['codex', 'antigravity']);
      } catch (preflightErr) {
        if (preflightErr instanceof ProviderPreflightError) {
          const errCode = preflightErr.code;
          const errMsg = preflightErr.message;
          const failedProviderId = preflightErr.providerId;

          if (attempt) {
            updateExecutionAttempt(attempt.id, {
              status: 'FAILED',
              completedAt: new Date().toISOString(),
              timeoutReason: errCode,
              diagnostics: { error: errMsg, code: errCode, provider: failedProviderId }
            });
          }

          validateTransition(task.status, TASK_STATES.FAILED);
          const durationMs = Date.now() - startTime;
          upsertTask({
            id: taskId,
            status: TASK_STATES.FAILED,
            completedAt: new Date().toISOString(),
            durationMs,
            error: {
              code: errCode,
              name: 'ProviderPreflightError',
              message: errMsg,
              providerId: failedProviderId,
              executablePath: preflightErr.details?.[failedProviderId]?.path || null,
              details: preflightErr.details
            }
          });
          emitEvent(TASK_STATES.FAILED, errMsg);
          recordEvent({
            eventType: EVENT_CLASSES.SYSTEM_EVENT,
            senderAgentId: 'system',
            senderRole: 'system',
            recipientAgentId: 'user',
            recipientRole: 'user',
            message: errMsg,
            payload: { code: errCode, failedProvider: failedProviderId },
            executionStage: TASK_STATES.FAILED
          });
          return getTask(taskId);
        }
        throw preflightErr;
      }

      let planResult;
      let contract;
      let validatedTargetFile;

      if (isResumedExecution && task.plan && task.contract) {
        planResult = { taskPlan: task.plan };
        contract = task.contract;
        const primaryTargetFile = (planResult.taskPlan.targetFiles && planResult.taskPlan.targetFiles[0]) || planResult.taskPlan.targetFile;
        validatedTargetFile = validateTargetPath(task.workspace, primaryTargetFile);

        validateTransition(task.status, TASK_STATES.RESUMING);
        upsertTask({ id: taskId, status: TASK_STATES.RESUMING, maxRevisions, revisionCount: 0 });
        emitEvent(TASK_STATES.RESUMING, `Resuming task with preserved contract and adaptive budget (Attempt ${attempt.attemptNumber})...`);
        recordEvent({
          eventType: EVENT_CLASSES.SYSTEM_EVENT,
          senderAgentId: 'orchestrator',
          senderRole: 'coordinator',
          recipientAgentId: 'all',
          recipientRole: 'all',
          message: `Execution resumed with preserved contract (Hash: ${contract.contractHash?.substring(0, 10)}..., Target: ${contract.targetFiles?.join(', ')})`,
          payload: { attemptId: attempt.id, plan: planResult.taskPlan, contract },
          executionStage: TASK_STATES.RESUMING
        });
      } else {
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
          payload: { role: 'analyst', prompt: task.prompt, workflow: routed.workflow, profile: projectIntelligence?.profileId },
          executionStage: TASK_STATES.PLANNING
        });

        const planStart = Date.now();
        planResult = await analystAgent.executePlan(task.prompt, task.workspace, {
          timeoutMs: timeouts.planning || budgetPolicy.planningTimeoutMs,
          model: analystAgent.model,
          userIntent,
          projectRoot: projectRoots.projectRoot,
          relativeProjectDir: projectRoots.relativeProjectDir
        });
        cumulativePlanningMs += (Date.now() - planStart);

        // Deliverable Integrity Validation (Bounded Replanning Loop, Max 2 Attempts)
        let planValidation = validatePlanAgainstIntent(planResult.taskPlan, userIntent);
        let replanAttempts = 0;
        while (!planValidation.valid && replanAttempts < 2) {
          replanAttempts++;
          recordEvent({
            eventType: EVENT_CLASSES.SYSTEM_EVENT,
            senderAgentId: 'system',
            senderRole: 'system',
            recipientAgentId: analystAgent.id,
            recipientRole: 'analyst',
            message: `Plan rejected by Intent Validator (Attempt ${replanAttempts}/2): ${planValidation.errors.join('; ')}. Replanning required.`,
            payload: { errors: planValidation.errors, plan: planResult.taskPlan },
            executionStage: TASK_STATES.PLANNING
          });
          emitEvent(TASK_STATES.PLANNING, `Plan rejected (${planValidation.errors.join('; ')}). Requesting revised plan from analyst (Attempt ${replanAttempts}/2)...`);

          const replanStart = Date.now();
          planResult = await analystAgent.executePlan(
            `${task.prompt}\n\nCRITICAL: PREVIOUS PLAN WAS REJECTED BY INTENT VALIDATOR:\n- ${planValidation.errors.join('\n- ')}\nYou MUST plan real working code files and executable entrypoints. Do NOT plan only contracts, markdown, or documentation.`,
            task.workspace,
            {
              timeoutMs: timeouts.planning,
              model: analystAgent.model,
              userIntent,
              projectRoot: projectRoots.projectRoot,
              relativeProjectDir: projectRoots.relativeProjectDir
            }
          );
          cumulativePlanningMs += (Date.now() - replanStart);
          planValidation = validatePlanAgainstIntent(planResult.taskPlan, userIntent);
        }

        if (!planValidation.valid) {
          const errorMsg = `Planning failed deliverable integrity validation: ${planValidation.errors.join('; ')}`;
          validateTransition(TASK_STATES.PLANNING, TASK_STATES.FAILED);
          upsertTask({
            id: taskId,
            status: TASK_STATES.FAILED,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - executionContext.startTime,
            error: {
              code: 'INTENT_VIOLATION',
              classification: 'INVALID_PLAN',
              message: errorMsg,
              errors: planValidation.errors
            }
          });
          recordEvent({
            eventType: EVENT_CLASSES.ESCALATION,
            senderAgentId: 'system',
            senderRole: 'system',
            recipientAgentId: 'all',
            recipientRole: 'all',
            message: `❌ Task failed: ${errorMsg}`,
            payload: { errors: planValidation.errors },
            executionStage: TASK_STATES.FAILED
          });
          emitEvent(TASK_STATES.FAILED, errorMsg);
          this._finishExecution(taskId, projectRoots?.projectRoot);
          return this.getTaskStatus(taskId);
        }

        const primaryTargetFile = (planResult.taskPlan.targetFiles && planResult.taskPlan.targetFiles[0]) || planResult.taskPlan.targetFile;
        validatedTargetFile = validateTargetPath(task.workspace, primaryTargetFile);

        const allowedDirs = (planResult.taskPlan.allowedDirectories && planResult.taskPlan.allowedDirectories.length > 0)
          ? planResult.taskPlan.allowedDirectories
          : (projectRoots.relativeProjectDir ? [projectRoots.relativeProjectDir] : []);

        // Phase 10.3.1 / 10.6 / 10.9: Enforce Immutable, Validated Task Contract with Profile and Intent
        contract = createContractFromPlan(planResult.taskPlan, task.prompt, task.workspace, {
          projectProfile: projectIntelligence?.profileId || 'generic-polyglot',
          platformConstraints: projectIntelligence?.platform || null,
          detectedToolchains: projectIntelligence?.requiredToolchains || [],
          allowedDirectories: allowedDirs,
          projectRoot: projectRoots.projectRoot,
          userIntent
        });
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

        // Phase 10.11: Checkpoint on Plan Completion
        saveExecutionCheckpoint({
          taskId,
          attemptId: attempt.id,
          checkpointType: 'PLAN_COMPLETED',
          stage: TASK_STATES.PLANNING,
          projectRoot: projectRoots.projectRoot,
          workspaceRoot: task.workspace,
          intentHash: userIntent?.intentHash,
          contractHash: contract.contractHash,
          contract,
          lastMilestone: 'Planning completed and contract established',
          pendingCriteria: contract.acceptanceCriteria
        });
      }

      // Phase 10.12 / 10.12.2: Decompose task into sequential milestones and persist in SQLite
      const milestones = this.milestoneCoordinator.decomposeTaskIntoMilestones(
        getTask(taskId),
        planResult.taskPlan,
        contract
      );

      recordEvent({
        eventType: EVENT_CLASSES.SYSTEM_EVENT,
        senderAgentId: 'orchestrator',
        senderRole: 'coordinator',
        recipientAgentId: 'all',
        recipientRole: 'all',
        message: `Milestone coordinator initialized ${milestones.length} milestone(s) for task ${taskId}`,
        payload: {
          milestoneCount: milestones.length,
          milestones: milestones.map(m => ({ id: m.id, seq: m.sequenceOrder, objective: m.objective, status: m.status }))
        },
        executionStage: 'PLANNING'
      });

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
      let lastEvidenceManifest = null;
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

        // Worker Preflight Check (Phase 10.9)
        const preflight = preflightWorkerCheck(workerAgent, task.workspace, activeContract);
        if (!preflight.passed) {
          const preflightMsg = `Worker preflight check failed: ${preflight.errors.join('; ')}`;
          validateTransition(getTask(taskId).status, TASK_STATES.FAILED);
          upsertTask({
            id: taskId,
            status: TASK_STATES.FAILED,
            completedAt: new Date().toISOString(),
            durationMs: Date.now() - executionContext.startTime,
            error: {
              code: 'WORKER_PREFLIGHT_FAILED',
              classification: 'ENVIRONMENT_ERROR',
              message: preflightMsg,
              errors: preflight.errors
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
            message: `❌ Worker preflight failed: ${preflightMsg}`,
            payload: { errors: preflight.errors },
            executionStage: TASK_STATES.IMPLEMENTING
          });
          emitEvent(TASK_STATES.FAILED, preflightMsg);
          this._finishExecution(taskId, projectRoots?.projectRoot);
          return this.getTaskStatus(taskId);
        }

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
        } else if (isResumedExecution) {
          const checkpoint = getLatestTaskCheckpoint(taskId);
          const pendingCriteria = checkpoint?.pendingCriteria || activeContract.acceptanceCriteria || [];
          let preservedCount = 0;
          try {
            const currentSnapshot = captureWorkspaceSnapshot(projectRoots.projectRoot);
            preservedCount = Object.keys(currentSnapshot.files || {}).length;
          } catch {}

          if (preservedCount > 0) {
            revisionFeedback = `RESUMING EXECUTION (Attempt ${attempt.attemptNumber || 2}):\nPreserved deliverables already exist on disk in ${projectRoots.relativeProjectDir || task.workspace}.\nRemaining criteria to complete:\n${pendingCriteria.map(c => `- ${typeof c === 'string' ? c : (c.description || JSON.stringify(c))}`).join('\n')}\nDO NOT rewrite existing working files from scratch. Complete the implementation satisfying all remaining criteria.`;
          } else {
            revisionFeedback = `RETRYING IMPLEMENTATION FROM VALIDATED PLAN (Attempt ${attempt.attemptNumber || 2}):\nPrevious worker execution timed out before writing files to disk.\nEstablish all required project deliverables from scratch in accordance with the established contract and acceptance criteria:\n${pendingCriteria.map(c => `- ${typeof c === 'string' ? c : (c.description || JSON.stringify(c))}`).join('\n')}\nImplement all target files cleanly within authorized workspace boundaries.`;
          }
        }

        // Phase 10.12 / 10.12.2: Resolve active ready milestone or reset last milestone if revising
        if (revisionRound > 1) {
          const allMs = this.milestoneCoordinator.getTaskMilestones(taskId);
          if (allMs.length > 0) {
            const lastMs = allMs[allMs.length - 1];
            this.milestoneCoordinator.resetMilestoneForRetry(lastMs.id);
          }
        }

        let activeMilestone = this.milestoneCoordinator.resolveNextMilestone(taskId);

        // Milestone execution loop: execute all ready / pending milestones sequentially
        while (activeMilestone) {
          // Check for cancellation or human review
          if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);
          if (getTask(taskId).status === TASK_STATES.NEEDS_HUMAN_REVIEW) {
            terminalReason = 'NEEDS_HUMAN_REVIEW';
            break;
          }

          // Mark active milestone RUNNING
          this.milestoneCoordinator.markMilestoneRunning(activeMilestone.id);
          validateTransition(getTask(taskId).status, TASK_STATES.IMPLEMENTING);
          upsertTask({
            id: taskId,
            status: TASK_STATES.IMPLEMENTING,
            activeMilestoneId: activeMilestone.id,
            ...getCumulativeMetrics()
          });

          emitEvent(
            TASK_STATES.IMPLEMENTING,
            `Executing Milestone ${activeMilestone.sequenceOrder}/${milestones.length}: "${activeMilestone.objective}" with worker agent: ${workerAgent.name}...`
          );

          // Build scoped worker context for this milestone
          const scopedContext = this.milestoneCoordinator.buildScopedWorkerContext(
            getTask(taskId),
            activeMilestone,
            activeContract
          );

          // Check if milestone deliverables exist on disk to set initialization flag
          const missingDeliverables = (activeMilestone.requiredDeliverables || []).filter(
            f => !fs.existsSync(path.resolve(task.workspace, f))
          );
          const isNewWorkspace = missingDeliverables.length === (activeMilestone.requiredDeliverables || []).length;

          // Milestone baseline snapshot
          const milestoneBaseline = takeWorkspaceSnapshot(task.workspace);

          // Checkpoint on Milestone/Worker Start
          updateExecutionAttempt(attempt.id, { stage: TASK_STATES.IMPLEMENTING });
          saveExecutionCheckpoint({
            taskId,
            attemptId: attempt.id,
            checkpointType: 'WORKER_STARTED',
            stage: TASK_STATES.IMPLEMENTING,
            projectRoot: projectRoots.projectRoot,
            workspaceRoot: task.workspace,
            intentHash: userIntent?.intentHash,
            contractHash: activeContract.contractHash,
            contract: activeContract,
            lastMilestone: `Milestone ${activeMilestone.sequenceOrder} started: ${activeMilestone.objective}`,
            pendingCriteria: activeMilestone.acceptanceCriteria
          });

          const msTargetFile = activeMilestone.requiredDeliverables?.[0] || activeContract.targetFiles[0];
          const validatedMsTarget = validateTargetPath(task.workspace, msTargetFile);

          const workerStart = Date.now();
          const workerResult = await workerAgent.executeWork(
            planResult.taskPlan,
            task.workspace,
            validatedMsTarget,
            {
              timeoutMs: timeouts.worker || budgetPolicy.workerTimeoutMs,
              hardDeadlineMs: timeouts.worker || budgetPolicy.workerTimeoutMs,
              softDeadlineMs: budgetPolicy.workerSoftDeadlineMs,
              startupGracePeriodMs: budgetPolicy.startupGracePeriodMs,
              noProgressTimeoutMs: budgetPolicy.noProgressTimeoutMs,
              softExtensionMs: budgetPolicy.softExtensionMs,
              maxSoftExtensions: budgetPolicy.maxSoftExtensions,
              model: workerAgent.model,
              contract: activeContract,
              revisionRound,
              revisionFeedback,
              scopedPrompt: scopedContext.scopedPrompt,
              hasNoFiles: isNewWorkspace,
              isNewWorkspace,
              onSpawn: (proc) => {
                executionContext.activePid = proc.pid;
              },
              onProgress: (prog) => {
                if (prog.type === 'FILE_MODIFIED') {
                  emitEvent(TASK_STATES.IMPLEMENTING, `Worker active progress on milestone ${activeMilestone.sequenceOrder}: modified file in ${projectRoots.relativeProjectDir}`);
                }
              },
              onSoftDeadline: ({ elapsedMs, deadlineMs }) => {
                emitEvent(TASK_STATES.IMPLEMENTING, `Worker approaching execution deadline for milestone ${activeMilestone.sequenceOrder} (${Math.round(elapsedMs / 1000)}s / ${Math.round(deadlineMs / 1000)}s)...`);
              },
              onDeadlineExtended: ({ newDeadlineMs, extensionsUsed, maxExtensions }) => {
                emitEvent(TASK_STATES.IMPLEMENTING, `Active progress detected. Milestone ${activeMilestone.sequenceOrder} deadline extended to ${Math.round(newDeadlineMs / 1000)}s (${extensionsUsed}/${maxExtensions}).`);
              }
            }
          );

          cumulativeWorkerMs += (workerResult.durationMs || (Date.now() - workerStart));
          upsertTask({
            id: taskId,
            ...getCumulativeMetrics()
          });

          logger.setPhase(`workerImplementation_milestone_${activeMilestone.sequenceOrder}_round_${revisionRound}`, workerResult);
          logger.setPhase('workerImplementation', workerResult);

          // Handle Worker Timeout or Subprocess Crash
          if (workerResult.timedOut || workerResult.exitCode !== 0) {
            const trigger = workerResult.terminationTrigger || (workerResult.timedOut ? 'HARD_DEADLINE_TIMEOUT' : 'EXECUTION_ERROR');
            const partialScope = evaluateScope(task.workspace, milestoneBaseline, activeContract);
            const partialDiff = generateComprehensiveDiff(task.workspace, partialScope);
            const hasPreservedFiles = Boolean(
              (partialDiff && partialDiff.trim().length > 0) ||
              (partialScope.changes?.added?.length > 0) ||
              (partialScope.changes?.modified?.length > 0)
            );

            let partialArtifact = null;
            if (partialDiff && partialDiff.trim().length > 0) {
              try {
                partialArtifact = saveArtifact({
                  taskId,
                  artifactType: 'unverified_partial_diff',
                  name: `partial-timeout-ms-${activeMilestone.sequenceOrder}-round-${revisionRound}.diff`,
                  content: partialDiff,
                  mimeType: 'text/x-diff'
                });
              } catch {}
            }

            const resumeStrategy = hasPreservedFiles ? 'CHECKPOINT' : 'RETRY_FROM_VALIDATED_PLAN';
            const timeoutCheckpoint = saveExecutionCheckpoint({
              taskId,
              attemptId: attempt.id,
              checkpointType: 'TIMEOUT_PRESERVATION',
              stage: 'TIMED_OUT',
              projectRoot: projectRoots.projectRoot,
              workspaceRoot: task.workspace,
              intentHash: userIntent?.intentHash,
              contractHash: activeContract.contractHash,
              contract: activeContract,
              artifacts: partialArtifact ? [partialArtifact] : [],
              lastMilestone: `Worker timed out on milestone ${activeMilestone.sequenceOrder} (${workerResult.durationMs}ms: ${trigger})`,
              pendingCriteria: activeMilestone.acceptanceCriteria,
              resumeStrategy,
              resumeEligibility: 'RESUME_AVAILABLE'
            });

            // Evaluate resume eligibility against persisted state
            const resumeEval = defaultResumeEligibilityEvaluator.evaluate(taskId, {
              checkpoint: timeoutCheckpoint,
              reconcile: true
            });

            // Autonomous Recovery Coordinator (Phase 10.12.2)
            const recoveryOutcome = await this.recoveryCoordinator.handleExecutionFailure({
              task: getTask(taskId),
              milestone: activeMilestone,
              workerResult,
              stage: TASK_STATES.IMPLEMENTING
            });

            updateExecutionAttempt(attempt.id, {
              status: workerResult.timedOut ? 'TIMED_OUT' : 'FAILED',
              stage: 'TIMED_OUT',
              completedAt: new Date().toISOString(),
              durationMs: workerResult.durationMs,
              timeoutReason: `${trigger} on milestone ${activeMilestone.sequenceOrder} after ${workerResult.durationMs}ms in round ${revisionRound}.`,
              diagnostics: {
                classification: workerResult.classification || (workerResult.timedOut ? 'TIMEOUT' : 'EXECUTION_ERROR'),
                terminationTrigger: trigger,
                actualElapsedMs: workerResult.durationMs,
                configuredHardDeadlineMs: budgetPolicy.workerTimeoutMs,
                effectiveInactivityDeadlineMs: budgetPolicy.noProgressTimeoutMs,
                startupGracePeriodMs: budgetPolicy.startupGracePeriodMs,
                hasPreservedFiles,
                milestoneId: activeMilestone.id,
                recoveryOutcome
              }
            });

            if (recoveryOutcome.requiresHumanReview || !recoveryOutcome.handled || recoveryOutcome.action === 'REQUEST_HUMAN_APPROVAL') {
              const targetState = workerResult.timedOut ? TASK_STATES.TIMED_OUT : TASK_STATES.NEEDS_HUMAN_REVIEW;
              validateTransition(TASK_STATES.IMPLEMENTING, targetState);
              upsertTask({
                id: taskId,
                status: targetState,
                completedAt: new Date().toISOString(),
                gitDiff: partialDiff,
                scope: partialScope,
                latestCheckpointId: timeoutCheckpoint.id,
                resumeEligibility: resumeEval.eligibility,
                ...getCumulativeMetrics({
                  error: {
                    code: workerResult.timedOut ? 'WORKER_TIMEOUT' : 'WORKER_EXECUTION_FAILED',
                    classification: workerResult.classification || 'TIMEOUT',
                    terminationTrigger: trigger,
                    actualElapsedMs: workerResult.durationMs,
                    configuredHardDeadlineMs: budgetPolicy.workerTimeoutMs,
                    hasPreservedFiles,
                    message: `Worker stopped on milestone ${activeMilestone.sequenceOrder} (${activeMilestone.objective}): ${recoveryOutcome.rationale}`,
                    recoveryDecision: recoveryOutcome.decision,
                    recoveryRationale: recoveryOutcome.rationale,
                    checkpointId: timeoutCheckpoint.id,
                    resumeEligibility: resumeEval.eligibility
                  }
                })
              });

              recordEvent({
                eventType: EVENT_CLASSES.ESCALATION,
                senderAgentId: 'system',
                senderRole: 'system',
                recipientAgentId: 'all',
                recipientRole: 'all',
                revisionRound,
                contractHash: activeContract.contractHash,
                message: `⚠️ Worker stopped on milestone ${activeMilestone.sequenceOrder} (${trigger}). Autonomous recovery held for human review: ${recoveryOutcome.rationale}`,
                payload: {
                  milestoneId: activeMilestone.id,
                  trigger,
                  recoveryOutcome
                },
                executionStage: targetState
              });

              emitEvent(targetState, `Worker stopped on milestone ${activeMilestone.sequenceOrder}: ${recoveryOutcome.rationale}`);
              this.lockManager.releaseMutationLock(projectRoots?.projectRoot, taskId);
              this._finishExecution(taskId, projectRoots?.projectRoot);
              return this.getTaskStatus(taskId);
            } else {
              // Recovery IS authorized! Retry this milestone
              emitEvent('AUTONOMOUS_RECOVERY', `Autonomous recovery authorized: ${recoveryOutcome.action} (${recoveryOutcome.decision}) - ${recoveryOutcome.rationale}`);
              recordEvent({
                eventType: EVENT_CLASSES.SYSTEM_EVENT,
                senderAgentId: 'orchestrator',
                senderRole: 'coordinator',
                recipientAgentId: 'all',
                recipientRole: 'all',
                message: `Autonomous recovery executed: ${recoveryOutcome.rationale}`,
                payload: recoveryOutcome,
                executionStage: TASK_STATES.IMPLEMENTING
              });
              continue;
            }
          }

          // Worker succeeded with exit code 0!
          // Verify milestone deliverables on disk
          const msVerification = this.milestoneCoordinator.verifyMilestoneDeliverables(
            activeMilestone,
            task.workspace
          );

          if (!msVerification.passed) {
            emitEvent('MILESTONE_FAILED', `Milestone ${activeMilestone.sequenceOrder} deliverables missing on disk: ${msVerification.missingFiles.join(', ')}`);
            const recoveryOutcome = await this.recoveryCoordinator.handleExecutionFailure({
              task: getTask(taskId),
              milestone: activeMilestone,
              error: new Error(msVerification.error),
              workerResult,
              stage: TASK_STATES.IMPLEMENTING
            });

            if (recoveryOutcome.requiresHumanReview || !recoveryOutcome.handled) {
              validateTransition(TASK_STATES.IMPLEMENTING, TASK_STATES.NEEDS_HUMAN_REVIEW);
              upsertTask({
                id: taskId,
                status: TASK_STATES.NEEDS_HUMAN_REVIEW,
                completedAt: new Date().toISOString(),
                ...getCumulativeMetrics({
                  error: {
                    code: 'MILESTONE_DELIVERABLES_MISSING',
                    message: `Milestone ${activeMilestone.sequenceOrder} failed: ${msVerification.error}. ${recoveryOutcome.rationale}`
                  }
                })
              });
              this.lockManager.releaseMutationLock(projectRoots?.projectRoot, taskId);
              this._finishExecution(taskId, projectRoots?.projectRoot);
              return this.getTaskStatus(taskId);
            } else {
              continue;
            }
          }

          // Deliverables verified! Save checkpoint & mark milestone PASSED
          const msCheckpoint = saveExecutionCheckpoint({
            taskId,
            attemptId: attempt.id,
            checkpointType: 'MILESTONE_COMPLETED',
            stage: TASK_STATES.IMPLEMENTING,
            projectRoot: projectRoots.projectRoot,
            workspaceRoot: task.workspace,
            intentHash: userIntent?.intentHash,
            contractHash: activeContract.contractHash,
            contract: activeContract,
            lastMilestone: `Milestone ${activeMilestone.sequenceOrder} completed: ${activeMilestone.objective}`,
            pendingCriteria: activeContract.acceptanceCriteria
          });

          this.milestoneCoordinator.markMilestonePassed(activeMilestone.id, null, msCheckpoint.id);
          emitEvent(
            'MILESTONE_PASSED',
            `Milestone ${activeMilestone.sequenceOrder} PASSED: "${activeMilestone.objective}" (${msVerification.existingFiles.join(', ')})`,
            {
              milestoneId: activeMilestone.id,
              deliverables: msVerification.existingFiles,
              checkpointId: msCheckpoint.id
            }
          );

          recordEvent({
            eventType: EVENT_CLASSES.SYSTEM_EVENT,
            senderAgentId: 'orchestrator',
            senderRole: 'coordinator',
            recipientAgentId: 'all',
            recipientRole: 'all',
            message: `Milestone ${activeMilestone.sequenceOrder} (${activeMilestone.objective}) passed verification.`,
            payload: {
              milestoneId: activeMilestone.id,
              deliverables: msVerification.existingFiles,
              checkpointId: msCheckpoint.id
            },
            executionStage: TASK_STATES.IMPLEMENTING
          });

          // Advance to next milestone
          activeMilestone = this.milestoneCoordinator.resolveNextMilestone(taskId);
        } // End of while (activeMilestone)

        emitEvent(
          TASK_STATES.IMPLEMENTING,
          `Worker ${workerAgent.name} finished milestone implementation sequence.`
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

        // Check deliverable existence (Phase 10.9)
        const missingTargetFiles = (activeContract.targetFiles || []).filter(tf => !fs.existsSync(path.resolve(task.workspace, tf)));
        const hasNoChanges = (!comprehensiveDiff || comprehensiveDiff.trim().length === 0) && missingTargetFiles.length > 0;

        let valRecord = null;
        let testEvidence = null;
        const valStart = Date.now();

        if (hasNoChanges && !task.testCmd) {
          valRecord = createValidationRecord({
            strategy: 'deliverable-verification',
            status: VALIDATION_STATUSES.FAILED_ASSERTION,
            passed: false,
            output: `Deliverable verification failed: Target file(s) missing on disk: ${missingTargetFiles.join(', ')}. No workspace file modifications detected.`,
            projectProfile: activeContract.projectProfile
          });
          testEvidence = {
            status: TEST_STATUSES.TEST_FAILED,
            passed: false,
            command: 'deliverable-verification',
            exitCode: 1,
            durationMs: 0,
            output: valRecord.output,
            strategy: 'deliverable-verification',
            validationRecord: valRecord
          };
        } else if (task.testCmd) {
          testEvidence = await executeTestStrategy(task.workspace, activeContract, task.testCmd, {
            timeoutMs: timeouts.test || 120000,
            projectProfile: activeContract.projectProfile
          });
          valRecord = testEvidence.validationRecord || createValidationRecord({
            status: testEvidence.status === TEST_STATUSES.TEST_PASSED ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
            exitCode: testEvidence.exitCode,
            output: testEvidence.output,
            command: testEvidence.command,
            projectProfile: activeContract.projectProfile
          });
        } else {
          try {
            valRecord = await defaultValidationRouter.validate(task.workspace, activeContract, {
              taskId,
              profileId: activeContract.projectProfile,
              timeoutMs: timeouts.test || 120000
            });
          } catch {}

          if (valRecord && valRecord.classification !== VALIDATION_STATUSES.VALIDATION_NOT_APPLICABLE) {
            testEvidence = {
              status: valRecord.classification === VALIDATION_STATUSES.PASSED ? TEST_STATUSES.TEST_PASSED : TEST_STATUSES.TEST_FAILED,
              passed: valRecord.passed,
              command: valRecord.command,
              exitCode: valRecord.exitCode,
              durationMs: valRecord.durationMs,
              output: valRecord.output,
              strategy: `adapter_${activeContract.projectProfile || 'custom'}`,
              validationRecord: valRecord
            };
          } else {
            testEvidence = await executeTestStrategy(task.workspace, activeContract, null, {
              timeoutMs: timeouts.test || 120000,
              projectProfile: activeContract.projectProfile
            });
            valRecord = testEvidence.validationRecord || createValidationRecord({
              status: testEvidence.status === TEST_STATUSES.TEST_PASSED ? VALIDATION_STATUSES.PASSED : VALIDATION_STATUSES.FAILED_ASSERTION,
              exitCode: testEvidence.exitCode,
              output: testEvidence.output,
              command: testEvidence.command,
              projectProfile: activeContract.projectProfile
            });
          }
        }
        cumulativeValidationMs += (Date.now() - valStart);
        lastTestEvidence = testEvidence;

        // Build and evaluate Evidence Manifest (Phase 10.4.3)
        const evidenceManifest = new EvidenceManifest({
          taskId,
          revisionRound,
          projectProfile: activeContract.projectProfile || 'generic-polyglot',
          criteria: activeContract.acceptanceCriteria || [],
          targetFiles: activeContract.targetFiles || []
        });

        evidenceManifest.evaluateCriteriaEvidence({
          gitDiff: comprehensiveDiff,
          scopeEvaluation,
          validationRecord: valRecord
        });

        const validationSummary = evidenceManifest.summarize();
        lastEvidenceManifest = evidenceManifest;

        try {
          let classification = 'FAILED';
          if (testEvidence.passed) classification = 'PASSED';
          else if (testEvidence.status === TEST_STATUSES.TEST_ENVIRONMENT_ERROR) classification = 'TEST_ENVIRONMENT_ERROR';
          else if (testEvidence.status === TEST_STATUSES.TEST_NOT_CONFIGURED) classification = 'SKIPPED_NOT_APPLICABLE';

          insertValidationRun(createValidationResult({
            taskId,
            attemptId: attempt?.id,
            strategy: testEvidence.strategy || 'automated_test',
            command: testEvidence.command || 'none',
            exitCode: testEvidence.exitCode !== undefined ? testEvidence.exitCode : (testEvidence.passed ? 0 : 1),
            durationMs: testEvidence.durationMs || 0,
            resultClassification: classification,
            output: testEvidence.output || '',
            relevantCriteria: activeContract.acceptanceCriteria || [],
            runnerIdentity: 'OrchestrationEngine'
          }));
        } catch {}

        upsertTask({
          id: taskId,
          testResults: testEvidence,
          evidenceManifest: evidenceManifest.toJSON(),
          validationSummary,
          ...getCumulativeMetrics()
        });
        logger.setPhase(`automatedTests_round_${revisionRound}`, testEvidence);
        logger.setPhase(`evidenceManifest_round_${revisionRound}`, evidenceManifest.toJSON());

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

        let manifestArtifact = null;
        try {
          manifestArtifact = saveArtifact({
            taskId,
            artifactType: 'evidence_manifest',
            name: `evidence-manifest-round-${revisionRound}.json`,
            content: JSON.stringify(evidenceManifest.toJSON(), null, 2),
            mimeType: 'application/json'
          });
        } catch {}

        recordEvent({
          eventType: EVENT_CLASSES.EVIDENCE_MANIFEST,
          senderAgentId: 'test_runner',
          senderRole: 'system',
          recipientAgentId: analystAgent.id,
          recipientRole: 'analyst',
          revisionRound,
          contractHash: activeContract.contractHash,
          message: `Evidence Manifest generated (Round ${revisionRound}): ${validationSummary.verifiedCount}/${validationSummary.totalRequirements} criteria verified, Category: ${validationSummary.overallCategory}`,
          payload: {
            summary: validationSummary,
            requirements: evidenceManifest.requirements
          },
          artifactReferences: [manifestArtifact, testArtifact].filter(Boolean),
          executionStage: TASK_STATES.TESTING
        });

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
          `Automated verification finished: ${testEvidence.status} (Category: ${validationSummary.overallCategory})`,
          testEvidence
        );

        // Check for cancellation
        if (getTask(taskId).status === TASK_STATES.CANCELLED) return this.getTaskStatus(taskId);

        // Phase 10.4.3 Policy: If validation failed due to host infrastructure/missing toolchain,
        // DO NOT execute worker code revisions! Halt automated revisions and escalate/block.
        if (validationSummary.hasInfrastructureBlocker) {
          emitEvent(TASK_STATES.TESTING, `Validation blocked by host infrastructure issue: ${validationSummary.remediationSummary}`);
          terminalReason = 'VALIDATION_INFRASTRUCTURE_ISSUE';
          break;
        }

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

        // Reconcile Evidence Manifest with Analyst Verification outcome (Phase 10.9.2 Repair)
        if (evidenceManifest && typeof evidenceManifest.reconcileWithAnalystVerification === 'function') {
          evidenceManifest.reconcileWithAnalystVerification(verification);
          const reconciledSummary = evidenceManifest.summarize();
          upsertTask({
            id: taskId,
            evidenceManifest: evidenceManifest.toJSON(),
            validationSummary: reconciledSummary
          });
          logger.setPhase(`evidenceManifest_round_${revisionRound}`, evidenceManifest.toJSON());

          try {
            saveArtifact({
              taskId,
              artifactType: 'evidence_manifest',
              name: `evidence-manifest-round-${revisionRound}.json`,
              content: JSON.stringify(evidenceManifest.toJSON(), null, 2),
              mimeType: 'application/json'
            });
          } catch {}
        }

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

        // Strict Orchestrator Test Policy: If tests explicitly ran and failed or had environment error, override approval
        const testHasFailed = testEvidence && (
          testEvidence.status === TEST_STATUSES.TEST_FAILED ||
          testEvidence.status === TEST_STATUSES.TEST_ENVIRONMENT_ERROR ||
          testEvidence.passed === false
        );
        if (testHasFailed) {
          isApproved = false;
          reviewStatus = 'FAILED';
          if (reviewResult.review) {
            reviewResult.review.isApproved = false;
            reviewResult.review.reviewStatus = 'FAILED';
            reviewResult.review.qaVerdict = `[MANDATORY TEST FAILURE] Automated test evidence reported ${testEvidence.status} (exit ${testEvidence.exitCode}). ${reviewResult.review.qaVerdict || ''}`.trim();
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
      // FINAL RESOLUTION (Phase 10.11.3 Completion Gate Verification)
      // -------------------------------------------------------------
      const totalDurationMs = Date.now() - executionContext.startTime;
      const currentTaskStatus = getTask(taskId).status;

      const gateDecision = defaultCompletionGateEvaluator.evaluate({
        task: getTask(taskId),
        contract: activeContract,
        testResults: lastTestEvidence,
        analystVerification: lastVerification,
        qaReview: lastReview,
        evidenceManifest: lastEvidenceManifest?.toJSON() || getTask(taskId)?.evidenceManifest,
        scope: lastScope
      });

      if (!gateDecision.isTechnicallyVerified) {
        isApproved = false;
        if (!terminalReason) {
          terminalReason = gateDecision.gateStatus;
        }
      }

      upsertTask({
        id: taskId,
        verificationAssessment: gateDecision.verificationAssessment
      });

      if (isApproved) {
        validateTransition(currentTaskStatus, TASK_STATES.COMPLETED);
        logger.setStatus('COMPLETED_SUCCESS');
        const logPath = logger.save();

        updateExecutionAttempt(attempt.id, {
          status: 'COMPLETED',
          stage: TASK_STATES.COMPLETED,
          completedAt: new Date().toISOString(),
          durationMs: totalDurationMs
        });

        saveExecutionCheckpoint({
          taskId,
          attemptId: attempt.id,
          checkpointType: 'QA_COMPLETED',
          stage: TASK_STATES.COMPLETED,
          projectRoot: projectRoots.projectRoot,
          workspaceRoot: task.workspace,
          intentHash: userIntent?.intentHash,
          contractHash: activeContract.contractHash,
          contract: activeContract,
          lastMilestone: 'Task completed successfully and verified by QA',
          pendingCriteria: []
        });

        upsertTask({
          id: taskId,
          status: TASK_STATES.COMPLETED,
          completedAt: new Date().toISOString(),
          durationMs: totalDurationMs,
          logPath,
          error: null,
          ...getCumulativeMetrics()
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

        // Phase 10.7: Artifact Manifest creation for deliverables
        try {
          const artifactManifest = new ArtifactManifest({
            taskId,
            projectProfile: activeContract ? activeContract.projectProfile : 'generic-polyglot'
          });
          if (activeContract && activeContract.targetFiles) {
            for (const tf of activeContract.targetFiles) {
              const fullTf = path.join(task.workspace, tf);
              if (fs.existsSync(fullTf)) {
                try {
                  artifactManifest.addArtifact({
                    filePath: fullTf,
                    artifactType: 'source_file',
                    isDeliverable: true
                  });
                } catch {}
              }
            }
          }
          upsertTask({
            id: taskId,
            artifactManifest: artifactManifest.toJSON()
          });
        } catch {}

        this._finishExecution(taskId, projectRoots?.projectRoot);
        return this.getTaskStatus(taskId);
      }

      // If not approved: Determine terminal state
      let finalState = TASK_STATES.FAILED;
      let failureCode = 'QA_REJECTED';
      let failureMessage = lastReview?.qaVerdict || 'Implementation did not satisfy acceptance criteria.';

      if (terminalReason === 'VALIDATION_INFRASTRUCTURE_ISSUE') {
        finalState = TASK_STATES.BLOCKED;
        failureCode = 'VALIDATION_INFRASTRUCTURE_ISSUE';
        failureMessage = lastTestEvidence?.validationRecord?.explanation ||
          lastTestEvidence?.output ||
          'Required compiler, SDK, or build toolchain is missing on the host.';
      } else if (terminalReason === 'NEEDS_HUMAN_REVIEW') {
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

      updateExecutionAttempt(attempt.id, {
        status: finalState,
        stage: finalState,
        completedAt: new Date().toISOString(),
        durationMs: totalDurationMs,
        diagnostics: { failureCode, failureMessage }
      });

      if (finalState === TASK_STATES.NEEDS_HUMAN_REVIEW) {
        saveExecutionCheckpoint({
          taskId,
          attemptId: attempt.id,
          checkpointType: 'HUMAN_REVIEW_PRESERVATION',
          stage: TASK_STATES.NEEDS_HUMAN_REVIEW,
          projectRoot: projectRoots.projectRoot,
          workspaceRoot: task.workspace,
          intentHash: userIntent?.intentHash,
          contractHash: activeContract?.contractHash,
          contract: activeContract,
          lastMilestone: `Task held for human review (${failureMessage})`,
          pendingCriteria: (activeContract?.acceptanceCriteria || []).filter(c => {
            const desc = typeof c === 'string' ? c : c.description;
            const evalMatch = lastReview?.criteriaEvaluations?.find(e => e.criterion === desc);
            return !evalMatch || !evalMatch.satisfied;
          })
        });
      }

      upsertTask({
        id: taskId,
        status: finalState,
        completedAt: new Date().toISOString(),
        durationMs: totalDurationMs,
        logPath,
        error: {
          code: failureCode,
          message: failureMessage
        },
        ...getCumulativeMetrics()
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

      // Phase 10.7: Artifact Manifest creation on failure/blocked
      try {
        const artifactManifest = new ArtifactManifest({
          taskId,
          projectProfile: activeContract ? activeContract.projectProfile : 'generic-polyglot'
        });
        if (activeContract && activeContract.targetFiles) {
          for (const tf of activeContract.targetFiles) {
            const fullTf = path.join(task.workspace, tf);
            if (fs.existsSync(fullTf)) {
              try {
                artifactManifest.addArtifact({
                  filePath: fullTf,
                  artifactType: 'source_file',
                  isDeliverable: false
                });
              } catch {}
            }
          }
        }
        upsertTask({
          id: taskId,
          artifactManifest: artifactManifest.toJSON()
        });
      } catch {}

      this._finishExecution(taskId, projectRoots?.projectRoot);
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
      if (attempt) {
        updateExecutionAttempt(attempt.id, {
          status: 'FAILED',
          stage: errorStatus,
          completedAt: new Date().toISOString(),
          durationMs: totalDurationMs,
          timeoutReason: err.message
        });
      }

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
      this._finishExecution(taskId, projectRoots?.projectRoot);
      return this.getTaskStatus(taskId);
    }
  }

  /**
   * Resumes a previously interrupted, timed-out, or halted task from its latest checkpoint.
   *
   * @param {string} taskId
   * @param {string} attemptId
   * @param {object} [options]
   * @returns {Promise<object>}
   */
  async executeResumedTask(taskId, attemptId, options = {}) {
    return this.executeTask(taskId, {
      ...options,
      attemptId,
      isResumed: true
    });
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
  engine,
  ProviderPreflightError,
  runProviderPreflight
};
