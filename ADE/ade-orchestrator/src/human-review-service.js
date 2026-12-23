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
   * Rejects tasks in non-reviewable states (QUEUED, PLANNING, IMPLEMENTING, VERIFYING, TESTING, REVISING),
   * tasks with UNKNOWN verdict lacking review evidence, and APPROVE_WITH_EXCEPTIONS without exceptions/rationale.
   */
  async approveTask(taskId, options = {}) {
    const task = getTask(taskId);
    if (!task) {
      const err = new Error(`Task "${taskId}" not found.`);
      err.statusCode = 404;
      err.code = 'TASK_NOT_FOUND';
      throw err;
    }

    const {
      withExceptions = false,
      exceptions = [],
      message = '',
      rationale = '',
      actor = 'human-reviewer',
      idempotencyKey = null
    } = options;

    const writtenRationale = (message || rationale || '').trim();

    // 1. Enforce approvable state gates
    const NON_APPROVABLE_STATES = new Set([
      'QUEUED',
      'PLANNING',
      'IMPLEMENTING',
      'VERIFYING',
      'TESTING',
      'REVISING'
    ]);

    if (NON_APPROVABLE_STATES.has(task.status)) {
      const err = new Error(
        `Invalid State: Cannot approve task "${taskId}" while in state "${task.status}". Task must complete execution and produce reviewable results before human approval.`
      );
      err.statusCode = 409;
      err.code = 'TASK_NOT_REVIEWABLE';
      throw err;
    }

    // 2. Technical Verdict & Review Evidence Check
    const originalVerdict = task.analystVerification?.verdict || task.review?.reviewStatus || 'UNKNOWN';
    const hasCompletedReviewEvidence = Boolean(
      task.analystVerification ||
      task.review ||
      task.evidenceManifest ||
      (task.testResults && task.testResults.status)
    );

    if (originalVerdict === 'UNKNOWN' && !hasCompletedReviewEvidence) {
      const err = new Error(
        `Invalid State: Task "${taskId}" has technical verdict "UNKNOWN" without completed review evidence. Tasks cannot be approved before technical evaluation has occurred.`
      );
      err.statusCode = 409;
      err.code = 'MISSING_REVIEW_EVIDENCE';
      throw err;
    }

    // 3. APPROVE_WITH_EXCEPTIONS Validation
    if (withExceptions) {
      if (!Array.isArray(exceptions) || exceptions.length === 0) {
        const err = new Error(
          'Validation Error: APPROVE_WITH_EXCEPTIONS requires at least one explicitly identified exception.'
        );
        err.statusCode = 400;
        err.code = 'MISSING_EXCEPTIONS';
        throw err;
      }

      if (!writtenRationale) {
        const err = new Error(
          'Validation Error: APPROVE_WITH_EXCEPTIONS requires a written rationale explaining why exceptions are accepted.'
        );
        err.statusCode = 400;
        err.code = 'MISSING_RATIONALE';
        throw err;
      }
    }

    const decision = withExceptions ? DECISION_TYPES.APPROVE_WITH_EXCEPTIONS : DECISION_TYPES.APPROVE_RESULT;
    const humanDisposition = withExceptions
      ? HUMAN_DISPOSITIONS.ACCEPTED_WITH_EXCEPTIONS
      : HUMAN_DISPOSITIONS.APPROVED;

    // 4. Idempotency & Conflict Check
    const existingDecisions = getHumanDecisions(taskId);
    if (existingDecisions.length > 0) {
      const matching = existingDecisions.find(d => {
        if (idempotencyKey && d.idempotencyKey === idempotencyKey) return true;
        return d.decision === decision && d.humanDisposition === humanDisposition;
      });

      if (matching) {
        return {
          success: true,
          taskId,
          decision: matching,
          humanDisposition: matching.humanDisposition,
          technicalVerdict: originalVerdict,
          task: getTask(taskId),
          idempotent: true
        };
      }

      // Check conflict: cannot approve if task was rejected unless overridden
      const lastDecision = existingDecisions[existingDecisions.length - 1];
      if (lastDecision.humanDisposition === HUMAN_DISPOSITIONS.REJECTED && !options.override) {
        const err = new Error(
          `Conflict: Task "${taskId}" was already rejected by human reviewer. Cannot approve without explicit override.`
        );
        err.statusCode = 409;
        err.code = 'DECISION_CONFLICT';
        throw err;
      }
    }

    // 5. Transaction-safe record
    const decisionMessage = writtenRationale || (withExceptions ? 'Approved with accepted exceptions by human reviewer.' : 'Approved by human reviewer.');
    const recordedDecision = recordHumanDecision({
      taskId,
      decision,
      humanDisposition,
      message: decisionMessage,
      exceptions,
      actor,
      originalVerdict,
      idempotencyKey
    });

    // 6. Record system & inter-agent event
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
      const err = new Error(`Task "${taskId}" not found.`);
      err.statusCode = 404;
      err.code = 'TASK_NOT_FOUND';
      throw err;
    }

    const {
      message = 'Result rejected by human reviewer.',
      actor = 'human-reviewer',
      idempotencyKey = null
    } = options;

    // Cannot reject a queued or in-progress task that hasn't completed
    const NON_REJECTABLE_STATES = new Set(['QUEUED', 'PLANNING', 'IMPLEMENTING', 'VERIFYING', 'TESTING', 'REVISING']);
    if (NON_REJECTABLE_STATES.has(task.status)) {
      const err = new Error(
        `Invalid State: Cannot reject task "${taskId}" while in state "${task.status}". Task execution must complete before review disposition can be set.`
      );
      err.statusCode = 409;
      err.code = 'TASK_NOT_REVIEWABLE';
      throw err;
    }

    const originalVerdict = task.analystVerification?.verdict || task.review?.reviewStatus || 'UNKNOWN';
    const decision = DECISION_TYPES.REJECT_RESULT;
    const humanDisposition = HUMAN_DISPOSITIONS.REJECTED;

    // Idempotency check
    const existingDecisions = getHumanDecisions(taskId);
    if (existingDecisions.length > 0) {
      const matching = existingDecisions.find(d => {
        if (idempotencyKey && d.idempotencyKey === idempotencyKey) return true;
        return d.decision === decision && d.humanDisposition === humanDisposition;
      });

      if (matching) {
        return {
          success: true,
          taskId,
          decision: matching,
          humanDisposition: matching.humanDisposition,
          technicalVerdict: originalVerdict,
          task,
          idempotent: true
        };
      }
    }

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
