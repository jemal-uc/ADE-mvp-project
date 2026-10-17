/**
 * Task Conversation, Human Review & Continuation Routes (Phase 10.10)
 * Exposes endpoints for interactive agent chat, durable human review dispositions,
 * and scoped task continuations.
 */

const { engine } = require('../../engine');
const { getTask } = require('../../db');
const { defaultConversationService } = require('../../conversation-service');
const { defaultHumanReviewService } = require('../../human-review-service');
const { ContinuationCoordinator } = require('../../continuation-coordinator');
const { defaultIntentRouter, INTENT_TYPES } = require('../../intent-router');

const coordinator = new ContinuationCoordinator(engine);

async function conversationRoutes(fastify, options) {
  /**
   * GET /api/tasks/:id/conversation
   * Retrieves unified chronological conversation timeline.
   */
  fastify.get('/api/tasks/:id/conversation', async (req, reply) => {
    const { id } = req.params;
    const { limit = 200, offset = 0, after = 0 } = req.query || {};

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
      const timeline = defaultConversationService.getUnifiedTimeline(id, {
        limit: Number(limit) || 200,
        offset: Number(offset) || 0,
        afterSequence: Number(after) || 0
      });
      return timeline;
    } catch (err) {
      reply.code(500).send({
        statusCode: 500,
        error: 'ConversationTimelineError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/conversation/messages
   * Natural language chat composer submission with intent classification.
   */
  fastify.post('/api/tasks/:id/conversation/messages', async (req, reply) => {
    const { id } = req.params;
    const body = req.body || {};
    const { message, idempotencyKey = null } = body;

    if (!message || typeof message !== 'string' || !message.trim()) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "message" is required and cannot be empty.'
      });
      return;
    }

    const task = getTask(id);
    if (!task) {
      reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: `Task "${id}" not found.`
      });
      return;
    }

    // 1. Classify intent
    const intent = defaultIntentRouter.classifyIntent(message, task);

    // 2. Route based on intent
    if (intent.intentType === INTENT_TYPES.QUESTION || intent.intentType === INTENT_TYPES.GENERAL_DISCUSSION) {
      try {
        const qaResult = await defaultConversationService.answerQuestion(id, message, { idempotencyKey });
        return {
          success: true,
          taskId: id,
          intent,
          question: qaResult.question,
          answer: qaResult.answer
        };
      } catch (err) {
        reply.code(500).send({
          statusCode: 500,
          error: 'AskAgentError',
          message: err.message
        });
        return;
      }
    }

    // For action intents (APPROVAL, REVISION, REJECTION, FOLLOW_UP):
    // Record user message, return intent classification, and indicate confirmation requirement
    const { addConversationMessage } = require('../../db');
    const userMsg = addConversationMessage({
      taskId: id,
      senderType: 'USER',
      senderRole: 'user',
      messageType: intent.intentType,
      content: message.trim(),
      idempotencyKey
    });

    let coordinatorReply = null;
    let continuationPreview = null;

    if (intent.intentType === INTENT_TYPES.REVISION_REQUEST || intent.intentType === INTENT_TYPES.FOLLOW_UP_FEATURE) {
      const isFollowUp = intent.intentType === INTENT_TYPES.FOLLOW_UP_FEATURE;
      try {
        continuationPreview = await coordinator.previewRevision(id, message.trim(), { isFollowUp });
        const replyText = `[REPORTED] ${isFollowUp ? 'Follow-up feature' : 'Revision'} request recognized: "${message.trim()}".\nContinuation preview generated (${continuationPreview.continuationId}).\nStatus: AWAITING_CONFIRMATION. Execution has NOT started yet. Please confirm to launch.\nScope: ${(continuationPreview.scopedPlan?.targetFiles || []).join(', ') || 'Project root'}\nProject Root: ${continuationPreview.reusedProjectRoot}`;

        coordinatorReply = addConversationMessage({
          taskId: id,
          senderType: 'COORDINATOR',
          senderRole: 'coordinator',
          messageType: 'CONTINUATION_PREVIEW',
          content: replyText,
          metadata: {
            continuationId: continuationPreview.continuationId,
            confirmationToken: continuationPreview.confirmationToken,
            status: 'AWAITING_CONFIRMATION',
            scopedPlan: continuationPreview.scopedPlan
          }
        });
      } catch (err) {
        const errorText = `[REPORTED] Could not generate continuation preview: ${err.message}`;
        coordinatorReply = addConversationMessage({
          taskId: id,
          senderType: 'COORDINATOR',
          senderRole: 'coordinator',
          messageType: 'ERROR',
          content: errorText
        });
      }
    } else if (intent.intentType === INTENT_TYPES.APPROVAL) {
      coordinatorReply = addConversationMessage({
        taskId: id,
        senderType: 'COORDINATOR',
        senderRole: 'coordinator',
        messageType: 'APPROVAL_INSTRUCTION',
        content: `[REPORTED] Approval intent recognized. Please review any open criteria and submit your decision using the "Approve Result" or "Accept With Exceptions" button in the Human Review panel.`
      });
    } else if (intent.intentType === INTENT_TYPES.REJECTION) {
      coordinatorReply = addConversationMessage({
        taskId: id,
        senderType: 'COORDINATOR',
        senderRole: 'coordinator',
        messageType: 'REJECTION_INSTRUCTION',
        content: `[REPORTED] Rejection intent recognized. Please confirm your rejection decision using the "Reject Result" button in the Human Review panel.`
      });
    }

    return {
      success: true,
      taskId: id,
      intent,
      userMessage: userMsg,
      coordinatorMessage: coordinatorReply,
      continuation: continuationPreview,
      requiresConfirmation: intent.requiresConfirmation,
      status: continuationPreview ? 'AWAITING_CONFIRMATION' : undefined,
      suggestedAction: intent.suggestedAction,
      instructions: continuationPreview
        ? 'Continuation preview generated. Execution has NOT started yet. Please review and confirm to launch.'
        : 'Action intent recognized. Please confirm via the corresponding action control.'
    };
  });

  /**
   * POST /api/tasks/:id/ask
   * Explicit grounded question answering about a task.
   */
  fastify.post('/api/tasks/:id/ask', async (req, reply) => {
    const { id } = req.params;
    const { question, idempotencyKey = null } = req.body || {};

    if (!question || typeof question !== 'string' || !question.trim()) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "question" is required and cannot be empty.'
      });
      return;
    }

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
      const qaResult = await defaultConversationService.answerQuestion(id, question, { idempotencyKey });
      return {
        success: true,
        taskId: id,
        question: qaResult.question,
        answer: qaResult.answer,
        response: qaResult.answer
      };
    } catch (err) {
      reply.code(500).send({
        statusCode: 500,
        error: 'AskAgentError',
        message: err.message
      });
    }
  });

  /**
   * GET /api/tasks/:id/human-review
   * Fetches review status and decision history for a task.
   */
  fastify.get('/api/tasks/:id/human-review', async (req, reply) => {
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
      const status = defaultHumanReviewService.getReviewStatus(id);
      return status;
    } catch (err) {
      reply.code(500).send({
        statusCode: 500,
        error: 'HumanReviewStatusError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/approve
   * Submits a human approval decision (with or without exceptions).
   */
  fastify.post('/api/tasks/:id/approve', async (req, reply) => {
    const { id } = req.params;
    const { withExceptions = false, exceptions = [], message = '', actor = 'human-reviewer', idempotencyKey = null } = req.body || {};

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
      const result = await defaultHumanReviewService.approveTask(id, {
        withExceptions: Boolean(withExceptions),
        exceptions,
        message,
        actor,
        idempotencyKey
      });
      return result;
    } catch (err) {
      const status = err.statusCode || 400;
      reply.code(status).send({
        statusCode: status,
        error: err.code || 'ApprovalError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/reject
   * Submits a human rejection decision.
   */
  fastify.post('/api/tasks/:id/reject', async (req, reply) => {
    const { id } = req.params;
    const { message = 'Result rejected by human reviewer.', actor = 'human-reviewer', idempotencyKey = null } = req.body || {};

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
      const result = await defaultHumanReviewService.rejectTask(id, {
        message,
        actor,
        idempotencyKey
      });
      return result;
    } catch (err) {
      const status = err.statusCode || 400;
      reply.code(status).send({
        statusCode: status,
        error: err.code || 'RejectionError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/revisions/preview
   * Generates a previewed continuation plan with confirmation token.
   */
  fastify.post('/api/tasks/:id/revisions/preview', async (req, reply) => {
    const { id } = req.params;
    const { instructions, isFollowUp = false, revisionBudget = 2 } = req.body || {};

    if (!instructions || typeof instructions !== 'string' || !instructions.trim()) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "instructions" is required.'
      });
      return;
    }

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
      const preview = await coordinator.previewRevision(id, instructions, {
        isFollowUp: Boolean(isFollowUp),
        revisionBudget: Number(revisionBudget) || 2
      });
      return preview;
    } catch (err) {
      const statusCode = err.statusCode || (err.message?.includes('not found') ? 404 : (err.message?.includes('not exist') ? 404 : 400));
      reply.code(statusCode).send({
        statusCode,
        error: 'RevisionPreviewError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/revisions/confirm
   * Confirms and launches execution of a previewed continuation.
   */
  fastify.post('/api/tasks/:id/revisions/confirm', async (req, reply) => {
    const { token, async: isAsync = true } = req.body || {};

    if (!token || typeof token !== 'string') {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Field "token" is required.'
      });
      return;
    }

    try {
      const result = await coordinator.confirmRevision(token, { async: isAsync });
      return result;
    } catch (err) {
      const statusCode = err.statusCode || (err.code === 'INVALID_TOKEN' ? 404 : (err.code === 'WORKSPACE_LOCKED' || err.code === 'INVALID_STATE' ? 409 : (err.code === 'EXPIRED_TOKEN' ? 410 : 400)));
      reply.code(statusCode).send({
        statusCode,
        error: err.code || 'ConfirmationError',
        message: err.message
      });
    }
  });

  /**
   * POST /api/tasks/:id/revisions/cancel
   * Cancels a pending or active continuation.
   */
  fastify.post('/api/tasks/:id/revisions/cancel', async (req, reply) => {
    const { token, continuationId } = req.body || {};
    const ref = token || continuationId;

    if (!ref) {
      reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Either "token" or "continuationId" is required.'
      });
      return;
    }

    try {
      const result = coordinator.cancelContinuation(ref);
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
   * GET /api/tasks/:id/continuations
   * Retrieves continuation history and linked tasks for a parent task.
   */
  fastify.get('/api/tasks/:id/continuations', async (req, reply) => {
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
      const continuations = coordinator.getContinuations(id);
      return continuations;
    } catch (err) {
      reply.code(500).send({
        statusCode: 500,
        error: 'ContinuationsListError',
        message: err.message
      });
    }
  });
}

module.exports = conversationRoutes;
