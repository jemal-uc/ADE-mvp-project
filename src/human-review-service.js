/**
 * Human Review Service (Phase 10.10)
 * Manages durable human decisions (approvals, approvals with exceptions, rejections).
 *
 * Technical Invariant:
 * Human acceptance NEVER rewrites historical technical verdicts.
 * An Analyst MISMATCH or QA FAILED remains an immutable technical record.
 * Human disposition is stored separately in `human_disposition` and `human_decisions`.
 */

const {
  getTask,
  upsertTask,
  recordHumanDecision,
  getHumanDecisions,
  addTaskEvent
} = require('./db');
const { recordInterAgentEvent, eventBus, EVENT_CLASSES } = require('./events');

const DECISION_TYPES = {
  APPROVE_RESULT: 'APPROVE_RESULT',
  APPROVE_WITH_EXCEPTIONS: 'APPROVE_WITH_EXCEPTIONS',
  REQUEST_REVISION: 'REQUEST_REVISION',
  REJECT_RESULT: 'REJECT_RESULT'
};

const HUMAN_DISPOSITIONS = {
  APPROVED: 'APPROVED',
  ACCEPTED_WITH_EXCEPTIONS: 'ACCEPTED_WITH_EXCEPTIONS',
  REVISION_REQUESTED: 'REVISION_REQUESTED',
  REJECTED: 'REJECTED'
};

class HumanReviewService {
  /**
   * Submits a human approval decision for a task.
   */
  async approveTask(taskId, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    const {
      withExceptions = false,
      exceptions = [],
      message = '',
      actor = 'human-reviewer',
      idempotencyKey = null
    } = options;

    const originalVerdict = task.analystVerification?.verdict || task.review?.reviewStatus || 'UNKNOWN';
    const decision = withExceptions ? DECISION_TYPES.APPROVE_WITH_EXCEPTIONS : DECISION_TYPES.APPROVE_RESULT;
    const humanDisposition = withExceptions
      ? HUMAN_DISPOSITIONS.ACCEPTED_WITH_EXCEPTIONS
      : HUMAN_DISPOSITIONS.APPROVED;

    // Idempotent record
    const recordedDecision = recordHumanDecision({
      taskId,
      decision,
      humanDisposition,
      message: message || (withExceptions ? 'Approved with accepted exceptions by human reviewer.' : 'Approved by human reviewer.'),
      exceptions,
      actor,
      originalVerdict,
      idempotencyKey
    });

    // Record system & inter-agent event
    const eventMsg = withExceptions
      ? `Human Reviewer accepted result WITH EXCEPTIONS (${exceptions.length} accepted exceptions). Technical verdict "${originalVerdict}" preserved.`
      : `Human Reviewer accepted result. Technical verdict "${originalVerdict}" preserved.`;

    addTaskEvent(taskId, 'HUMAN_APPROVAL', eventMsg, {
      decision,
      humanDisposition,
      actor,
      exceptions
    });

    try {
      recordInterAgentEvent({
        taskId,
        eventType: EVENT_CLASSES.HUMAN_INTERVENTION,
        senderAgentId: actor,
        sourceAgent: actor,
        senderRole: 'human-reviewer',
        recipientAgentId: 'all',
        targetAgent: 'all',
        recipientRole: 'all',
        message: eventMsg,
        payload: {
          decision,
          humanDisposition,
          exceptions,
          originalVerdict,
          actor
        },
        executionStage: 'HUMAN_REVIEW'
      });
    } catch {}

    // Emit live event
    try {
      eventBus.emit(`task:${taskId}`, {
        taskId,
        eventType: 'HUMAN_DECISION',
        decision,
        humanDisposition,
        message: eventMsg,
        timestamp: recordedDecision.createdAt
      });
    } catch {}

    const updatedTask = getTask(taskId);
    return {
      success: true,
      taskId,
      decision: recordedDecision,
      humanDisposition,
      technicalVerdict: originalVerdict,
      task: updatedTask
    };
  }

  /**
   * Submits a human rejection decision for a task.
   */
  async rejectTask(taskId, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    const {
      message = 'Result rejected by human reviewer.',
      actor = 'human-reviewer',
      idempotencyKey = null
    } = options;

    const originalVerdict = task.analystVerification?.verdict || task.review?.reviewStatus || 'UNKNOWN';
    const decision = DECISION_TYPES.REJECT_RESULT;
    const humanDisposition = HUMAN_DISPOSITIONS.REJECTED;

    const recordedDecision = recordHumanDecision({
      taskId,
      decision,
      humanDisposition,
      message,
      actor,
      originalVerdict,
      idempotencyKey
    });

    const eventMsg = `Human Reviewer rejected result: ${message}. Technical verdict "${originalVerdict}" preserved.`;
    addTaskEvent(taskId, 'HUMAN_REJECTION', eventMsg, {
      decision,
      humanDisposition,
      actor,
      message
    });

    try {
      recordInterAgentEvent({
        taskId,
        eventType: EVENT_CLASSES.HUMAN_INTERVENTION,
        senderAgentId: actor,
        sourceAgent: actor,
        senderRole: 'human-reviewer',
        recipientAgentId: 'all',
        targetAgent: 'all',
        recipientRole: 'all',
        message: eventMsg,
        payload: {
          decision,
          humanDisposition,
          originalVerdict,
          actor,
          message
        },
        executionStage: 'HUMAN_REVIEW'
      });
    } catch {}

    try {
      eventBus.emit(`task:${taskId}`, {
        taskId,
        eventType: 'HUMAN_DECISION',
        decision,
        humanDisposition,
        message: eventMsg,
        timestamp: recordedDecision.createdAt
      });
    } catch {}

    const updatedTask = getTask(taskId);
    return {
      success: true,
      taskId,
      decision: recordedDecision,
      humanDisposition,
      technicalVerdict: originalVerdict,
      task: updatedTask
    };
  }

  /**
   * Retrieves pending human review state and history for a task.
   */
  getReviewStatus(taskId) {
    const task = getTask(taskId);
    if (!task) {
      throw new Error(`Task "${taskId}" not found.`);
    }

    const decisions = getHumanDecisions(taskId);
    const requiresReview = task.status === 'NEEDS_HUMAN_REVIEW' && !task.humanDisposition;

    const unmetCriteria = [];
    if (task.analystVerification?.criteriaEvaluations) {
      task.analystVerification.criteriaEvaluations.forEach(ce => {
        if (!ce.satisfied) unmetCriteria.push(ce);
      });
    }

    return {
      taskId,
      status: task.status,
      humanDisposition: task.humanDisposition || null,
      requiresReview,
      technicalVerdict: task.analystVerification?.verdict || task.review?.reviewStatus || 'UNKNOWN',
      unmetCriteria,
      decisionHistory: decisions
    };
  }
}

const defaultHumanReviewService = new HumanReviewService();

module.exports = {
  DECISION_TYPES,
  HUMAN_DISPOSITIONS,
  HumanReviewService,
  defaultHumanReviewService
};
