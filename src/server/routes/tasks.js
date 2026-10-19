/**
 * Task Management & Server-Sent Events (SSE) Routes
 */

const fs = require('fs');
const path = require('path');
const { engine } = require('../../engine');
const {
  getTaskEvents,
  getTask,
  upsertTask,
  addTaskEvent,
  getConversationMessages,
  listExecutionAttempts,
  getLatestExecutionAttempt,
  listTaskCheckpoints,
  getLatestTaskCheckpoint,
  getValidationRuns,
  getValidationPolicies,
  insertValidationPolicy,
  listTaskMilestones,
  getTaskMilestone,
  getTaskRecoveryPolicy,
  upsertTaskRecoveryPolicy
} = require('../../db');
const { isTerminalState } = require('../../state-machine');
const { getInterAgentEvents, eventBus } = require('../../events');
const { getArtifact, listTaskArtifacts } = require('../../artifacts');
const { defaultResumeEligibilityEvaluator } = require('../../resume-evaluator');
const { defaultResumeCoordinator } = require('../../resume-coordinator');
const { previewPreflightRecovery, confirmPreflightRecovery } = require('../../recovery-coordinator');
const {
  validateRecoveryPolicy,
  createDefaultRecoveryPolicy,
  getPolicyAuthorizationStatus,
  POLICY_AUTHORIZATION_STATUS
} = require('../../recovery/policy');
const { defaultCompletionGateEvaluator } = require('../../completion-gate');
const { resolveEffectiveValidationPolicy, EFFECTIVE_STRATEGIES } = require('../../validation/policy');
const { defaultRevalidationCoordinator } = require('../../validation/revalidation-coordinator');

async function taskRoutes(fastify, options) {
  /**
   * POST /api/tasks
   * Submits a new multi-agent development task.
   */
  fastify.post('/api/tasks', async (req, reply) => {
    const body = req.body || {};
    const { prompt, task: taskPrompt, workspace, testCmd, roles, timeouts, maxRevisions, async = true } = body;

    const actualPrompt = prompt || taskPrompt;
    if (!actualPrompt || typeof actualPrompt !== 'string' || !actualPrompt.trim()) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "prompt" is required.'
      });
      return;
    }

    if (!workspace || typeof workspace !== 'string' || !workspace.trim()) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "workspace" is required.'
      });
      return;
    }

    try {
      const task = engine.createTask({
        task: actualPrompt,
        workspace,
        testCmd,
        roles,
        timeouts,
        maxRevisions
      });

      if (async) {
        // Kick off in background asynchronously
        setImmediate(() => {
          engine.executeTask(task.id, { timeouts, maxRevisions }).catch(err => {
            fastify.log.error(`Background task execution error for ${task.id}: ${err.message}`);
          });
        });

        reply.code(201).send({
          success: true,
          taskId: task.id,
          task
        });
      } else {
        const completedTask = await engine.executeTask(task.id, { timeouts, maxRevisions });
        reply.code(200).send({
          success: true,
          taskId: task.id,
          task: completedTask
        });
      }
    } catch (err) {
      reply.code(400).send({
        statusCode: 400,
        error: err.name || 'TaskCreationError',
        message: err.message
      });
    }
  });

  /**
   * GET /api/tasks
   * Lists tasks with optional status and pagination filters.
   */
  fastify.get('/api/tasks', async (req, reply) => {
    const { status, limit = 50, offset = 0, search, workspace } = req.query || {};
    try {
      const parsedLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
      const parsedOffset = Math.max(Number(offset) || 0, 0);
      const filterStatus = status && status !== 'ALL' ? String(status).toUpperCase() : undefined;
      const filterSearch = search && String(search).trim() ? String(search).trim() : undefined;
      const filterWorkspace = workspace && String(workspace).trim() ? String(workspace).trim() : undefined;

      const filters = {
        status: filterStatus,
        search: filterSearch,
        workspace: filterWorkspace
      };

      const totalCount = engine.countTasks ? engine.countTasks(filters) : undefined;
      const tasks = engine.listTasks({
        ...filters,
        limit: parsedLimit,
        offset: parsedOffset
      });

      return {
        tasks,
        count: tasks.length,
        totalCount: totalCount !== undefined ? totalCount : tasks.length,
        limit: parsedLimit,
        offset: parsedOffset
      };
    } catch (err) {
      reply.code(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message
      });
    }
  });

  /**
   * GET /api/tasks/:id
   * Retrieves single task detail by ID including event history and live reconciled resume eligibility.
   */
  fastify.get('/api/tasks/:id', async (req, reply) => {
    const { id } = req.params;
    const task = engine.getTaskStatus(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    // Phase 10.11.2: Reconcile live resume eligibility against current workspace snapshot & locks
    if (['TIMED_OUT', 'FAILED', 'INTERRUPTED', 'CANCELED'].includes(task.status)) {
      try {
        const liveEval = defaultResumeEligibilityEvaluator.evaluate(task, { reconcile: true });
        task.resumeEligibility = liveEval.eligibility;
        task.resumeEligibilityReasons = liveEval.reasons;
        task.recommendedStrategy = liveEval.recommendedStrategy;
      } catch {}
    }

    // Phase 10.11.3: Attach verification assessment, validation policy, and validation runs
    try {
      const runs = getValidationRuns(id);
      const policy = resolveEffectiveValidationPolicy(task, task.contract);
      const gateEval = defaultCompletionGateEvaluator.evaluate({
        task,
        contract: task.contract,
        testResults: task.testResults,
        validationRuns: runs,
        analystVerification: task.analystVerification,
        qaReview: task.review,
        evidenceManifest: task.evidenceManifest,
        scope: task.scope
      });

      task.verificationAssessment = gateEval.verificationAssessment;
      task.validationPolicy = policy;
      task.latestValidationRun = runs.length > 0 ? runs[runs.length - 1] : null;
    } catch {}

    return { task };
  });

  /**
   * POST /api/tasks/:id/cancel
   * Cancels a running or queued task.
   */
  fastify.post('/api/tasks/:id/cancel', async (req, reply) => {
    const { id } = req.params;
    const { reason = 'Cancelled via Web UI.' } = req.body || {};

    try {
      const result = engine.cancelTask(id, reason);
      return result;
    } catch (err) {
      reply.code(400).send({
        statusCode: 400,
        error: 'CancellationError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/request-review
   * Requests human intervention/review on an active or revising task.
   */
  fastify.post('/api/tasks/:id/request-review', async (req, reply) => {
    const { id } = req.params;
    const { reason = 'Human review requested via Web UI.' } = req.body || {};

    try {
      const result = engine.requestHumanReview(id, reason);
      if (result && result.success === false) {
        return reply.code(result.statusCode || 409).send({
          statusCode: result.statusCode || 409,
          error: 'Conflict',
          message: result.message
        });
      }
      return result;
    } catch (err) {
      const statusCode = err.statusCode || (err.message && err.message.includes('not found') ? 404 : (err.message && (err.message.includes('terminal state') || err.message.includes('Invalid transition')) ? 409 : 400));
      reply.code(statusCode).send({
        statusCode,
        error: statusCode === 404 ? 'Not Found' : statusCode === 409 ? 'Conflict' : 'HumanReviewError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/pause-revisions
   * Pauses the automated revision loop on a task.
   */
  fastify.post('/api/tasks/:id/pause-revisions', async (req, reply) => {
    const { id } = req.params;
    const { reason = 'Revision loop paused via Web UI.' } = req.body || {};

    try {
      const result = engine.pauseRevisions(id, reason);
      if (result && result.success === false) {
        return reply.code(result.statusCode || 409).send({
          statusCode: result.statusCode || 409,
          error: 'Conflict',
          message: result.message
        });
      }
      return result;
    } catch (err) {
      const statusCode = err.statusCode || (err.message && err.message.includes('not found') ? 404 : (err.message && (err.message.includes('terminal state') || err.message.includes('Invalid transition')) ? 409 : 400));
      reply.code(statusCode).send({
        statusCode,
        error: statusCode === 404 ? 'Not Found' : statusCode === 409 ? 'Conflict' : 'PauseRevisionsError',
        message: err.message
      });
    }
  });

  /**
   * GET /api/tasks/:id/events
   * Server-Sent Events (SSE) live execution stream with sequence tracking and replay.
   */
  fastify.get('/api/tasks/:id/events', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);

    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    // Configure headers for SSE
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.setHeader('X-Accel-Buffering', 'no');
    reply.raw.flushHeaders();

    // Check Last-Event-ID header or ?after query parameter for replay
    const lastEventHeader = req.headers['last-event-id'];
    const afterParam = req.query ? req.query.after : undefined;
    const afterSeq = lastEventHeader ? parseInt(lastEventHeader, 10) : (afterParam ? parseInt(afterParam, 10) : 0);
    const validAfterSeq = Number.isInteger(afterSeq) && afterSeq >= 0 ? afterSeq : 0;

    // Send historical execution state first so UI synchronizes state immediately
    const pastEvents = getTaskEvents(id);
    reply.raw.write(`event: history\ndata: ${JSON.stringify({ taskId: id, events: pastEvents, currentStatus: task.status })}\n\n`);

    // Replay inter-agent events (either from beginning if fresh connection, or from afterSequence if reconnecting)
    const replayEvents = getInterAgentEvents(id, { afterSequence: validAfterSeq });
    for (const ev of replayEvents) {
      reply.raw.write(`id: ${ev.sequenceNumber}\nevent: inter-agent-event\ndata: ${JSON.stringify(ev)}\n\n`);
    }

    // Replay conversation messages (Phase 10.10)
    try {
      const pastMessages = getConversationMessages(id, { afterSequence: validAfterSeq });
      for (const msg of pastMessages) {
        reply.raw.write(`id: ${msg.sequenceNumber}\nevent: conversation-message\ndata: ${JSON.stringify(msg)}\n\n`);
      }
    } catch {}

    // Progress event listener (engine pipeline)
    const progressListener = (payload) => {
      if (payload.taskId === id) {
        reply.raw.write(`event: progress\ndata: ${JSON.stringify(payload)}\n\n`);
        if (isTerminalState(payload.stage)) {
          const finalTask = getTask(id);
          reply.raw.write(`event: terminal\ndata: ${JSON.stringify({ taskId: id, status: payload.stage, task: finalTask })}\n\n`);
        }
      }
    };

    // Cancellation listener
    const cancelListener = (payload) => {
      if (payload.taskId === id) {
        reply.raw.write(`event: cancelled\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    // Inter-agent live event listener
    const interAgentListener = (ev) => {
      if (ev.taskId === id) {
        reply.raw.write(`id: ${ev.sequenceNumber}\nevent: inter-agent-event\ndata: ${JSON.stringify(ev)}\n\n`);
      }
    };

    // Conversation live message listener (Phase 10.10)
    const conversationMsgListener = (msg) => {
      if (msg.taskId === id) {
        reply.raw.write(`id: ${msg.sequenceNumber}\nevent: conversation-message\ndata: ${JSON.stringify(msg)}\n\n`);
      }
    };

    engine.on('progress', progressListener);
    engine.on('taskCancelled', cancelListener);
    eventBus.on(`task:${id}`, interAgentListener);
    eventBus.on(`task:${id}:message`, conversationMsgListener);

    // Heartbeat keepalive every 15 seconds
    const heartbeatTimer = setInterval(() => {
      try {
        reply.raw.write(': keepalive\n\n');
      } catch {
        // Stream closed
      }
    }, 15000);

    // Clean up on connection close
    req.raw.on('close', () => {
      clearInterval(heartbeatTimer);
      engine.removeListener('progress', progressListener);
      engine.removeListener('taskCancelled', cancelListener);
      eventBus.removeListener(`task:${id}`, interAgentListener);
      eventBus.removeListener(`task:${id}:message`, conversationMsgListener);
    });

    // If task is already in terminal state, inform client
    if (isTerminalState(task.status)) {
      reply.raw.write(`event: terminal\ndata: ${JSON.stringify({ taskId: id, status: task.status, task })}\n\n`);
    }
  });

  /**
   * GET /api/tasks/:id/logs
   * Retrieves the raw audit log for a task.
   */
  fastify.get('/api/tasks/:id/logs', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);

    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    let auditLogContent = null;
    if (task.logPath && fs.existsSync(task.logPath)) {
      try {
        auditLogContent = JSON.parse(fs.readFileSync(task.logPath, 'utf8'));
      } catch {
        auditLogContent = fs.readFileSync(task.logPath, 'utf8');
      }
    }

    const events = getTaskEvents(id);

    return {
      taskId: id,
      status: task.status,
      logPath: task.logPath,
      auditLog: auditLogContent,
      events
    };
  });

  /**
   * GET /api/tasks/:id/inter-agent-events
   * Retrieves structured agent-to-agent communication events with pagination and filtering.
   */
  fastify.get('/api/tasks/:id/inter-agent-events', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);

    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    const { after, stage, eventType, revisionRound, limit, offset } = req.query || {};
    const interAgentEvents = getInterAgentEvents(id, {
      afterSequence: after !== undefined ? Number(after) : undefined,
      stage,
      eventType,
      revisionRound: revisionRound !== undefined ? Number(revisionRound) : undefined,
      limit: limit !== undefined ? Number(limit) : undefined,
      offset: offset !== undefined ? Number(offset) : undefined
    });

    return {
      taskId: id,
      count: interAgentEvents.length,
      events: interAgentEvents
    };
  });

  /**
   * GET /api/tasks/:id/artifacts
   * Lists artifacts generated during task execution.
   */
  fastify.get('/api/tasks/:id/artifacts', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);

    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    const artifacts = listTaskArtifacts(id);
    return {
      taskId: id,
      count: artifacts.length,
      artifacts
    };
  });

  /**
   * GET /api/tasks/:id/artifacts/:artifactId
   * Retrieves artifact content and metadata with directory traversal protection.
   */
  fastify.get('/api/tasks/:id/artifacts/:artifactId', async (req, reply) => {
    const { id, artifactId } = req.params;
    const task = getTask(id);

    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    try {
      const artifact = getArtifact(id, artifactId);
      if (!artifact) {
        reply.code(404).send({
          statusCode: 404,
          error: 'Not Found',
          message: `Artifact "${artifactId}" not found for task "${id}".`
        });
        return;
      }

      return {
        taskId: id,
        artifactId,
        artifact: artifact.record,
        content: artifact.content
      };
    } catch (err) {
      if (err.name === 'ArtifactSecurityError') {
        reply.code(403).send({
          statusCode: 403,
          error: 'Forbidden',
          message: err.message
        });
        return;
      }
      reply.code(500).send({
        statusCode: 500,
        error: 'Internal Server Error',
        message: err.message
      });
    }
  });

  /**
   * GET /api/tasks/:id/attempts
   * Lists all execution attempts for a task.
   */
  fastify.get('/api/tasks/:id/attempts', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    const attempts = listExecutionAttempts(id);
    return {
      taskId: id,
      count: attempts.length,
      attempts
    };
  });

  /**
   * GET /api/tasks/:id/attempts/latest
   * Retrieves the most recent execution attempt for a task.
   */
  fastify.get('/api/tasks/:id/attempts/latest', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    const latestAttempt = getLatestExecutionAttempt(id);
    return {
      taskId: id,
      attempt: latestAttempt
    };
  });

  /**
   * GET /api/tasks/:id/checkpoints
   * Lists all execution checkpoints persisted for a task.
   */
  fastify.get('/api/tasks/:id/checkpoints', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    const checkpoints = listTaskCheckpoints(id);
    return {
      taskId: id,
      count: checkpoints.length,
      checkpoints
    };
  });

  /**
   * GET /api/tasks/:id/checkpoints/latest
   * Retrieves the latest execution checkpoint for a task.
   */
  fastify.get('/api/tasks/:id/checkpoints/latest', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    const latestCheckpoint = getLatestTaskCheckpoint(id);
    return {
      taskId: id,
      checkpoint: latestCheckpoint
    };
  });

  /**
   * GET /api/tasks/:id/resume-eligibility
   * Evaluates 13-point resume eligibility criteria for a task.
   */
  fastify.get('/api/tasks/:id/resume-eligibility', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    const evaluation = defaultResumeEligibilityEvaluator.evaluate(task, { reconcile: true });
    return {
      taskId: id,
      evaluation
    };
  });

  /**
   * POST /api/tasks/:id/resume/preview
   * Phase 1: Previews a resume operation and generates a single-use confirmation token.
   */
  fastify.post('/api/tasks/:id/resume/preview', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    try {
      const preview = await defaultResumeCoordinator.previewResume(id, req.body || {});
      return preview;
    } catch (err) {
      reply.code(err.statusCode || 400).send({
        statusCode: err.statusCode || 400,
        error: err.code || 'ResumePreviewError',
        message: err.message,
        details: err.details || null
      });
    }
  });

  /**
   * POST /api/tasks/:id/resume/confirm
   * Phase 2: Verifies single-use token and dispatches the resumed execution attempt.
   */
  fastify.post('/api/tasks/:id/resume/confirm', async (req, reply) => {
    const { id } = req.params;
    const { token, async = true, force = false } = req.body || {};

    if (!token || typeof token !== 'string') {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "token" is required for resume confirmation.'
      });
      return;
    }

    try {
      const result = await defaultResumeCoordinator.confirmResume(id, token, { async, force });
      return result;
    } catch (err) {
      reply.code(err.statusCode || 400).send({
        statusCode: err.statusCode || 400,
        error: err.code || 'ResumeConfirmationError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/resume/cancel
   * Cancels a pending resume operation.
   */
  fastify.post('/api/tasks/:id/resume/cancel', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    return {
      success: true,
      taskId: id,
      message: 'Resume preview cancelled.'
    };
  });

  /**
   * POST /api/tasks/:id/recover/preview
   * Previews recovery of a task that failed before implementation started (e.g. at preflight).
   */
  fastify.post('/api/tasks/:id/recover/preview', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    try {
      const preview = await previewPreflightRecovery(id, req.body || {});
      return preview;
    } catch (err) {
      reply.code(err.statusCode || 400).send({
        statusCode: err.statusCode || 400,
        error: err.code || 'RecoveryPreviewError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/recover/confirm
   * Confirms preflight recovery with single-use token and dispatches execution.
   */
  fastify.post('/api/tasks/:id/recover/confirm', async (req, reply) => {
    const { id } = req.params;
    const { token } = req.body || {};

    if (!token || typeof token !== 'string') {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "token" is required for recovery confirmation.'
      });
      return;
    }

    try {
      const result = await confirmPreflightRecovery(id, token, { engine });
      return result;
    } catch (err) {
      reply.code(err.statusCode || 400).send({
        statusCode: err.statusCode || 400,
        error: err.code || 'RecoveryConfirmationError',
        message: err.message
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Phase 10.11.3: Validation History, Policy & Safe Revalidation Endpoints
  // ---------------------------------------------------------------------------

  /**
   * GET /api/tasks/:id/validation-history
   * Returns chronological list of all validation runs executed for the task.
   */
  fastify.get('/api/tasks/:id/validation-history', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const runs = getValidationRuns(id);
    return {
      taskId: id,
      validationRuns: runs,
      count: runs.length,
      latestRun: runs.length > 0 ? runs[runs.length - 1] : null,
      historicalTestResults: task.testResults || null
    };
  });

  /**
   * GET /api/tasks/:id/validation-policy
   * Returns the current effective validation policy, provenance, and available options.
   */
  fastify.get('/api/tasks/:id/validation-policy', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const policy = resolveEffectiveValidationPolicy(task, task.contract);
    const history = getValidationPolicies(id);

    return {
      taskId: id,
      policy,
      history
    };
  });

  /**
   * POST /api/tasks/:id/validation-policy/preview
   * Previews changing the validation policy for a task.
   */
  fastify.post('/api/tasks/:id/validation-policy/preview', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const { targetStrategy, targetCommand, rationale } = req.body || {};
    const currentPolicy = resolveEffectiveValidationPolicy(task, task.contract);

    return {
      taskId: id,
      currentPolicy,
      proposedPolicy: {
        effectiveStrategy: targetStrategy || currentPolicy.effectiveStrategy,
        command: targetCommand !== undefined ? targetCommand : (currentPolicy.originalCommand || ''),
        rationale: rationale || 'User authorized validation policy change',
        version: (currentPolicy.version || 1) + 1
      }
    };
  });

  /**
   * POST /api/tasks/:id/validation-policy/confirm
   * Confirms and persists an updated validation policy version.
   */
  fastify.post('/api/tasks/:id/validation-policy/confirm', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const { targetStrategy, targetCommand, rationale } = req.body || {};
    if (!targetStrategy) {
      return reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "targetStrategy" is required.'
      });
    }

    const currentPolicy = resolveEffectiveValidationPolicy(task, task.contract);
    const newPolicy = insertValidationPolicy({
      taskId: id,
      version: (currentPolicy.version || 1) + 1,
      originalCommand: targetCommand !== undefined ? targetCommand : (task.testCmd || 'npm test'),
      effectiveStrategy: targetStrategy,
      provenance: currentPolicy.provenance,
      userAuthorized: true,
      changeRationale: rationale || 'User authorized validation policy update via Web UI.',
      contractHash: task.contract?.contractHash || null
    });

    return {
      success: true,
      taskId: id,
      policy: newPolicy
    };
  });

  /**
   * POST /api/tasks/:id/revalidate/preview
   * Previews safe read-only revalidation of target deliverables.
   */
  fastify.post('/api/tasks/:id/revalidate/preview', async (req, reply) => {
    const { id } = req.params;
    try {
      const preview = await defaultRevalidationCoordinator.previewRevalidation(id, req.body || {});
      return preview;
    } catch (err) {
      return reply.code(err.statusCode || 400).send({
        statusCode: err.statusCode || 400,
        error: err.code || 'RevalidationPreviewError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/revalidate/confirm
   * Atomically verifies single-use token, acquires lock, executes validation only, and updates assessment.
   */
  fastify.post('/api/tasks/:id/revalidate/confirm', async (req, reply) => {
    const { id } = req.params;
    const { token, adoptStrategy, changeRationale } = req.body || {};

    if (!token || typeof token !== 'string') {
      return reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "token" is required for revalidation confirmation.'
      });
    }

    try {
      const result = await defaultRevalidationCoordinator.confirmRevalidation(id, token, {
        adoptStrategy,
        changeRationale
      });
      return result;
    } catch (err) {
      return reply.code(err.statusCode || 400).send({
        statusCode: err.statusCode || 400,
        error: err.code || 'RevalidationConfirmationError',
        message: err.message
      });
    }
  });

  /**
   * GET /api/tasks/:id/verification-assessment
   * Computes and returns the live verification assessment and gate status.
   */
  fastify.get('/api/tasks/:id/verification-assessment', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const runs = getValidationRuns(id);
    const assessment = defaultCompletionGateEvaluator.evaluate({
      task,
      contract: task.contract,
      testResults: task.testResults,
      validationRuns: runs,
      analystVerification: task.analystVerification,
      qaReview: task.review,
      evidenceManifest: task.evidenceManifest,
      scope: task.scope
    });

    return {
      taskId: id,
      ...assessment
    };
  });

  // ---------------------------------------------------------------------------
  // Phase 10.12: Milestones & Autonomous Recovery Endpoints
  // ---------------------------------------------------------------------------

  /**
   * GET /api/tasks/:id/milestones
   * Lists all milestone steps, dependencies, objectives, and verification states for a task.
   */
  fastify.get('/api/tasks/:id/milestones', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const milestones = listTaskMilestones(id);
    return {
      taskId: id,
      activeMilestoneId: task.activeMilestoneId || null,
      milestones,
      totalCount: milestones.length,
      passedCount: milestones.filter(m => m.status === 'PASSED').length
    };
  });

  /**
   * GET /api/tasks/:id/milestones/:milestoneId
   * Retrieves single milestone details with execution and evidence telemetry.
   */
  fastify.get('/api/tasks/:id/milestones/:milestoneId', async (req, reply) => {
    const { id, milestoneId } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const milestone = getTaskMilestone(milestoneId);
    if (!milestone || milestone.taskId !== id) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Milestone "${milestoneId}" not found for task "${id}".`
      });
    }

    return {
      taskId: id,
      milestone
    };
  });

  /**
   * GET /api/tasks/:id/recovery-policy
   * Retrieves the autonomous recovery policy configured for the task.
   */
  fastify.get('/api/tasks/:id/recovery-policy', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    let policy = getTaskRecoveryPolicy(id);
    if (!policy) {
      policy = createDefaultRecoveryPolicy(id, false);
      policy = upsertTaskRecoveryPolicy(policy);
    }

    const authorizationStatus = getPolicyAuthorizationStatus(policy);

    return {
      success: true,
      taskId: id,
      policy: {
        ...policy,
        authorizationStatus
      },
      authorizationStatus,
      autoRecoveryStatus: task.autoRecoveryStatus || 'IDLE',
      recoveryAttemptsCount: task.recoveryAttemptsCount || 0
    };
  });

  /**
   * PUT /api/tasks/:id/recovery-policy
   * Updates or explicitly configures the autonomous recovery policy for a task.
   */
  fastify.put('/api/tasks/:id/recovery-policy', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    let existingPolicy = getTaskRecoveryPolicy(id);
    if (!existingPolicy) {
      existingPolicy = createDefaultRecoveryPolicy(id, false);
    }
    const body = req.body || {};
    const merged = { ...existingPolicy, ...body, taskId: id };
    const validation = validateRecoveryPolicy(merged);
    if (!validation.valid) {
      return reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `Invalid recovery policy: ${validation.errors.join('; ')}`,
        errors: validation.errors
      });
    }

    const updated = upsertTaskRecoveryPolicy(merged);
    const authorizationStatus = getPolicyAuthorizationStatus(updated);

    return {
      success: true,
      taskId: id,
      policy: updated,
      authorizationStatus
    };
  });

  /**
   * POST /api/tasks/:id/recovery-policy/authorize
   * Explicitly authorizes autonomous recovery for a task with audit attribution.
   */
  fastify.post('/api/tasks/:id/recovery-policy/authorize', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    let policy = getTaskRecoveryPolicy(id);
    if (!policy) {
      policy = createDefaultRecoveryPolicy(id, false);
    }

    const now = new Date().toISOString();
    const approvedBy = req.body?.approvedBy || 'user';
    const updated = upsertTaskRecoveryPolicy({
      ...policy,
      taskId: id,
      userAuthorized: true,
      approvedAt: now,
      approvedBy,
      revokedAt: null,
      revokedBy: null
    });

    addTaskEvent(id, 'POLICY_AUTHORIZATION', `Autonomous recovery explicitly authorized by ${approvedBy} at ${now}.`, {
      approvedBy,
      approvedAt: now
    });

    return {
      success: true,
      taskId: id,
      policy: updated,
      authorizationStatus: getPolicyAuthorizationStatus(updated)
    };
  });

  /**
   * POST /api/tasks/:id/recovery-policy/revoke
   * Revokes user authorization for autonomous recovery on a task.
   */
  fastify.post('/api/tasks/:id/recovery-policy/revoke', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    let policy = getTaskRecoveryPolicy(id);
    if (!policy) {
      policy = createDefaultRecoveryPolicy(id, false);
    }

    const now = new Date().toISOString();
    const revokedBy = req.body?.revokedBy || 'user';
    const updated = upsertTaskRecoveryPolicy({
      ...policy,
      taskId: id,
      userAuthorized: false,
      revokedAt: now,
      revokedBy
    });

    upsertTask({
      id,
      autoRecoveryStatus: 'REVOKED'
    });

    addTaskEvent(id, 'POLICY_REVOCATION', `Autonomous recovery authorization revoked by ${revokedBy} at ${now}.`, {
      revokedBy,
      revokedAt: now
    });

    return {
      success: true,
      taskId: id,
      policy: updated,
      authorizationStatus: getPolicyAuthorizationStatus(updated)
    };
  });

  /**
   * POST /api/tasks/:id/recovery/pause
   * Pauses autonomous recovery loops for a task.
   */
  fastify.post('/api/tasks/:id/recovery/pause', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const result = engine.recoveryCoordinator.pauseRecovery(id);
    return result;
  });

  /**
   * POST /api/tasks/:id/recovery/resume
   * Resumes paused autonomous recovery for a task.
   */
  fastify.post('/api/tasks/:id/recovery/resume', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const result = engine.recoveryCoordinator.resumeRecovery(id);
    return result;
  });

  /**
   * POST /api/tasks/:id/recovery/cancel
   * Cancels autonomous recovery for a task.
   */
  fastify.post('/api/tasks/:id/recovery/cancel', async (req, reply) => {
    const { id } = req.params;
    const task = getTask(id);
    if (!task) {
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
    }

    const result = engine.recoveryCoordinator.cancelRecovery(id);
    return result;
  });
}

module.exports = taskRoutes;
