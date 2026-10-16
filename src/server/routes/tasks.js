/**
 * Task Management & Server-Sent Events (SSE) Routes
 */

const fs = require('fs');
const path = require('path');
const { engine } = require('../../engine');
const { getTaskEvents, getTask } = require('../../db');
const { isTerminalState } = require('../../state-machine');
const { getInterAgentEvents } = require('../../events');

async function taskRoutes(fastify, options) {
  /**
   * POST /api/tasks
   * Submits a new multi-agent development task.
   */
  fastify.post('/api/tasks', async (req, reply) => {
    const body = req.body || {};
    const { prompt, task: taskPrompt, workspace, testCmd, roles, timeouts, async = true } = body;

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
        timeouts
      });

      if (async) {
        // Kick off in background asynchronously
        setImmediate(() => {
          engine.executeTask(task.id, { timeouts }).catch(err => {
            fastify.log.error(`Background task execution error for ${task.id}: ${err.message}`);
          });
        });

        reply.code(201).send({
          success: true,
          taskId: task.id,
          task
        });
      } else {
        const completedTask = await engine.executeTask(task.id, { timeouts });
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
    const { status, limit = 50, offset = 0 } = req.query || {};
    try {
      const tasks = engine.listTasks({
        status: status ? String(status).toUpperCase() : undefined,
        limit: Math.min(Number(limit) || 50, 100),
        offset: Number(offset) || 0
      });

      return {
        tasks,
        count: tasks.length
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
   * Retrieves single task detail by ID including event history.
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
   * GET /api/tasks/:id/events
   * Server-Sent Events (SSE) live execution stream.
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

    // Send historical events first so UI synchronizes state immediately
    const pastEvents = getTaskEvents(id);
    reply.raw.write(`event: history\ndata: ${JSON.stringify({ taskId: id, events: pastEvents, currentStatus: task.status })}\n\n`);

    // Progress event listener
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

    engine.on('progress', progressListener);
    engine.on('taskCancelled', cancelListener);

    // Heartbeat keepalive every 15 seconds
    const heartbeatTimer = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 15000);

    // Clean up on connection close
    req.raw.on('close', () => {
      clearInterval(heartbeatTimer);
      engine.removeListener('progress', progressListener);
      engine.removeListener('taskCancelled', cancelListener);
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
   * Retrieves structured agent-to-agent communication events.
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

    const interAgentEvents = getInterAgentEvents(id);

    return {
      taskId: id,
      events: interAgentEvents
    };
  });
}

module.exports = taskRoutes;
