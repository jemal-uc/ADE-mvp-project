'use strict';

/**
 * Phase 10.12 Autonomous Recovery Coordinator
 * Orchestrates autonomous, bounded self-recovery workflows,
 * bridging failure classification, policy governance, and execution resumption.
 */

const db = require('../db');
const { classifyFailure } = require('./classifier');
const { createDefaultRecoveryPolicy } = require('./policy');
const { evaluateRecoveryDecision, RECOVERY_DECISIONS } = require('./decision-engine');
const MilestoneCoordinator = require('../milestones/coordinator');
const { recordInterAgentEvent } = require('../events');

class AutonomousRecoveryCoordinator {
  constructor(options = {}) {
    this.resumeCoordinator = options.resumeCoordinator || null;
    this.revalidationCoordinator = options.revalidationCoordinator || null;
    this.engine = options.engine || null;
  }

  setEngine(engineInstance) {
    this.engine = engineInstance;
  }

  setResumeCoordinator(resumeCoordinator) {
    this.resumeCoordinator = resumeCoordinator;
  }

  setRevalidationCoordinator(revalidationCoordinator) {
    this.revalidationCoordinator = revalidationCoordinator;
  }

  /**
   * Handles an execution failure during a milestone or task phase.
   * Evaluates classification and policy, selecting an authorized recovery action.
   * 
   * @param {Object} params
   * @param {Object} params.task
   * @param {Object} [params.milestone]
   * @param {Error|Object} [params.error]
   * @param {Object} [params.workerResult]
   * @param {Object} [params.validationResult]
   * @param {string} [params.stage]
   * @returns {Promise<Object>} { handled, action, decision, rationale, requiresHumanReview }
   */
  async handleExecutionFailure(params) {
    const {
      task,
      milestone = null,
      error = null,
      workerResult = null,
      validationResult = null,
      stage = 'IMPLEMENTING'
    } = params;

    const taskId = task.id;

    // 1. Classify failure
    const classificationResult = classifyFailure({
      stage,
      error,
      workerResult,
      validationResult,
      exitCode: workerResult?.exitCode ?? validationResult?.exitCode,
      output: workerResult?.rawOutput || validationResult?.output || '',
      stderr: workerResult?.error || '',
      watchdogTrigger: workerResult?.terminationTrigger,
      code: error?.code
    });

    // 2. Fetch recovery policy or initialize default
    let policy = db.getTaskRecoveryPolicy(taskId);
    if (!policy) {
      policy = createDefaultRecoveryPolicy(taskId, false);
      db.upsertTaskRecoveryPolicy(policy);
    }

    // 3. Fetch latest checkpoint
    const latestCheckpoint = db.getLatestTaskCheckpoint(taskId);

    // 4. Build execution history for circuit breaker
    const attempts = db.listExecutionAttempts(taskId);
    const executionHistory = attempts.map(att => ({
      classification: att.timeoutReason || (att.status === 'FAILED' ? 'PROCESS_CRASH' : 'UNKNOWN'),
      hasProgress: att.durationMs > 0 && att.status !== 'FAILED'
    }));

    // 5. Evaluate recovery decision
    const decisionResult = evaluateRecoveryDecision({
      task,
      milestone,
      policy,
      classificationResult,
      executionHistory,
      latestCheckpoint
    });

    const { decision, rationale, details, requiresHumanReview } = decisionResult;

    // 6. Record events in task events and inter-agent stream
    db.addTaskEvent(taskId, 'RECOVERY', `Autonomous recovery decision: ${decision} (${classificationResult.classification}) - ${rationale}`, {
      decision,
      classification: classificationResult.classification,
      details
    });

    try {
      recordInterAgentEvent({
        taskId,
        sender: 'recovery-coordinator',
        recipient: 'analyst',
        eventType: 'AUTONOMOUS_RECOVERY_DECISION',
        payload: {
          decision,
          classification: classificationResult.classification,
          rationale,
          milestoneId: milestone?.id || null,
          requiresHumanReview
        }
      });
    } catch {}

    // 7. Route based on decision
    if (requiresHumanReview || decision === RECOVERY_DECISIONS.STOP_BLOCKED || decision === RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL) {
      db.upsertTask({
        id: taskId,
        status: 'NEEDS_HUMAN_REVIEW',
        autoRecoveryStatus: 'NEEDS_HUMAN_REVIEW'
      });

      if (milestone) {
        MilestoneCoordinator.markMilestoneFailed(milestone.id, rationale, milestone.attemptCount || 0);
      }

      return {
        handled: true,
        action: 'REQUEST_HUMAN_APPROVAL',
        decision,
        rationale,
        requiresHumanReview: true,
        classification: classificationResult.classification
      };
    }

    if (decision === RECOVERY_DECISIONS.WAIT_FOR_PROVIDER) {
      const backoffMs = details.backoffMs || 2000;
      await new Promise(r => setTimeout(r, backoffMs));
      db.upsertTask({
        id: taskId,
        recoveryAttemptsCount: (task.recoveryAttemptsCount || 0) + 1,
        autoRecoveryStatus: 'RECOVERING'
      });
      return {
        handled: true,
        action: 'RETRY',
        decision,
        rationale,
        requiresHumanReview: false
      };
    }

    if (decision === RECOVERY_DECISIONS.RETRY_SAME_MILESTONE) {
      db.upsertTask({
        id: taskId,
        recoveryAttemptsCount: (task.recoveryAttemptsCount || 0) + 1,
        autoRecoveryStatus: 'RECOVERING'
      });

      if (milestone) {
        MilestoneCoordinator.resetMilestoneForRetry(milestone.id);
      }

      return {
        handled: true,
        action: 'RETRY_MILESTONE',
        decision,
        rationale,
        milestoneId: milestone?.id,
        requiresHumanReview: false
      };
    }

    if (decision === RECOVERY_DECISIONS.RESUME_FROM_CHECKPOINT) {
      db.upsertTask({
        id: taskId,
        recoveryAttemptsCount: (task.recoveryAttemptsCount || 0) + 1,
        autoRecoveryStatus: 'RECOVERING'
      });

      return {
        handled: true,
        action: 'RESUME_CHECKPOINT',
        decision,
        rationale,
        checkpointId: latestCheckpoint?.id,
        requiresHumanReview: false
      };
    }

    if (decision === RECOVERY_DECISIONS.REVALIDATE_ONLY) {
      db.upsertTask({
        id: taskId,
        autoRecoveryStatus: 'RECOVERING'
      });

      return {
        handled: true,
        action: 'REVALIDATE_ONLY',
        decision,
        rationale,
        requiresHumanReview: false
      };
    }

    if (decision === RECOVERY_DECISIONS.REQUEST_TARGETED_REVISION) {
      db.upsertTask({
        id: taskId,
        revisionCount: (task.revisionCount || 0) + 1,
        recoveryAttemptsCount: (task.recoveryAttemptsCount || 0) + 1,
        autoRecoveryStatus: 'RECOVERING'
      });

      return {
        handled: true,
        action: 'TARGETED_REVISION',
        decision,
        rationale,
        requiresHumanReview: false
      };
    }

    return {
      handled: false,
      decision,
      rationale,
      requiresHumanReview: true
    };
  }

  /**
   * Pauses autonomous recovery for a task.
   */
  pauseRecovery(taskId) {
    db.upsertTask({
      id: taskId,
      autoRecoveryStatus: 'PAUSED'
    });
    db.addTaskEvent(taskId, 'RECOVERY', 'Autonomous recovery paused by user.');
    return { success: true, taskId, autoRecoveryStatus: 'PAUSED' };
  }

  /**
   * Resumes autonomous recovery for a task.
   */
  resumeRecovery(taskId) {
    db.upsertTask({
      id: taskId,
      autoRecoveryStatus: 'RECOVERING'
    });
    db.addTaskEvent(taskId, 'RECOVERY', 'Autonomous recovery resumed.');
    return { success: true, taskId, autoRecoveryStatus: 'RECOVERING' };
  }

  /**
   * Cancels autonomous recovery for a task.
   */
  cancelRecovery(taskId) {
    db.upsertTask({
      id: taskId,
      autoRecoveryStatus: 'CANCELED'
    });
    db.addTaskEvent(taskId, 'RECOVERY', 'Autonomous recovery canceled by user.');
    return { success: true, taskId, autoRecoveryStatus: 'CANCELED' };
  }
}

module.exports = AutonomousRecoveryCoordinator;
