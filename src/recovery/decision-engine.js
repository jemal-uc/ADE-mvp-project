'use strict';

/**
 * Phase 10.12 Recovery Decision Engine
 * Determines the bounded, authorized, and safe recovery action for any failure,
 * enforcing circuit breakers, budget ceilings, and human review gates.
 */

const { FAILURE_CLASSIFICATIONS } = require('./classifier');
const { STRICTLY_PROHIBITED_AUTO_RECOVERIES } = require('./policy');

const RECOVERY_DECISIONS = Object.freeze({
  RETRY_SAME_MILESTONE: 'RETRY_SAME_MILESTONE',
  RESUME_FROM_CHECKPOINT: 'RESUME_FROM_CHECKPOINT',
  REVALIDATE_ONLY: 'REVALIDATE_ONLY',
  REQUEST_TARGETED_REVISION: 'REQUEST_TARGETED_REVISION',
  WAIT_FOR_PROVIDER: 'WAIT_FOR_PROVIDER',
  REQUEST_HUMAN_APPROVAL: 'REQUEST_HUMAN_APPROVAL',
  STOP_BLOCKED: 'STOP_BLOCKED',
  STOP_COMPLETED: 'STOP_COMPLETED'
});

/**
 * Evaluates execution context and selects the canonical recovery decision.
 * 
 * @param {Object} params
 * @param {Object} params.task
 * @param {Object} [params.milestone]
 * @param {Object} [params.policy]
 * @param {Object} params.classificationResult
 * @param {Array} [params.executionHistory]
 * @param {Object} [params.latestCheckpoint]
 * @returns {Object} { decision, rationale, details, requiresHumanReview }
 */
function evaluateRecoveryDecision(params = {}) {
  const {
    task,
    milestone = null,
    policy = null,
    classificationResult,
    executionHistory = [],
    latestCheckpoint = null
  } = params;

  const classification = classificationResult?.classification || FAILURE_CLASSIFICATIONS.UNKNOWN;
  const reason = classificationResult?.reason || 'Unknown failure';

  // 1. Completion or explicit cancel
  if (classification === FAILURE_CLASSIFICATIONS.USER_CANCELED) {
    return {
      decision: RECOVERY_DECISIONS.STOP_BLOCKED,
      rationale: 'Task was explicitly canceled by the user.',
      details: { classification, reason },
      requiresHumanReview: false
    };
  }

  // 2. Strict security containment: NEVER auto-recover scope violations, auth failures, or checkpoint conflicts
  if (STRICTLY_PROHIBITED_AUTO_RECOVERIES.includes(classification)) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: `Security Containment: Failure classification '${classification}' involves security, authorization, or checkpoint integrity boundaries and strictly requires human review.`,
      details: { classification, reason, securityBoundary: true },
      requiresHumanReview: true
    };
  }

  // 3. Provider executable missing / discovery failure
  if (classification === FAILURE_CLASSIFICATIONS.PROVIDER_UNAVAILABLE) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: `Provider CLI executable could not be found or executed. Human configuration or path verification is required.`,
      details: { classification, reason },
      requiresHumanReview: true
    };
  }

  // 4. Policy enablement and authorization check
  if (!policy || !policy.enabled) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: 'Autonomous recovery policy is disabled for this task. Human intervention is required to proceed.',
      details: { classification, reason, policyEnabled: false },
      requiresHumanReview: true
    };
  }

  if (policy.revokedAt) {
    return {
      decision: RECOVERY_DECISIONS.STOP_BLOCKED,
      rationale: `Autonomous recovery policy was explicitly revoked at ${policy.revokedAt}. Autonomous retry is prohibited.`,
      details: { classification, reason, policyRevoked: true, revokedAt: policy.revokedAt },
      requiresHumanReview: true
    };
  }

  if (policy.expiresAt && Date.now() > new Date(policy.expiresAt).getTime()) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: `Autonomous recovery policy expired at ${policy.expiresAt}. Human re-authorization is required.`,
      details: { classification, reason, policyExpired: true, expiresAt: policy.expiresAt },
      requiresHumanReview: true
    };
  }

  if (!policy.userAuthorized) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: 'Autonomous recovery policy is not authorized by the user. Requesting human review before proceeding.',
      details: { classification, reason, userAuthorized: false },
      requiresHumanReview: true
    };
  }

  // 5. Permitted classification check
  const permitted = Array.isArray(policy.permittedClassifications) ? policy.permittedClassifications : [];
  if (!permitted.includes(classification)) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: `Classification '${classification}' is not included in the task's permitted autonomous recovery classifications.`,
      details: { classification, reason, permittedClassifications: permitted },
      requiresHumanReview: true
    };
  }

  // 6. Circuit breaker: 2 consecutive identical failures without progress
  if (executionHistory.length >= 2) {
    const lastTwo = executionHistory.slice(-2);
    const bothSameClassification = lastTwo.every(h => h.classification === classification);
    const zeroProgress = lastTwo.every(h => !h.hasProgress);
    if (bothSameClassification && zeroProgress) {
      return {
        decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
        rationale: `Circuit Breaker Tripped: Detected 2 consecutive identical failures of type '${classification}' with zero progress. Terminating autonomous retry loop to prevent runaway cycles.`,
        details: { classification, consecutiveCount: 2, circuitBreakerTripped: true },
        requiresHumanReview: true
      };
    }
  }

  // 7. Tripartite Execution Budget Ceilings
  const currentAttempts = (task?.recoveryAttemptsCount || 0);
  const maxAttempts = policy.maxRecoveryAttempts || 3;
  if (currentAttempts >= maxAttempts) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: `Budget Limit Reached: Maximum autonomous recovery attempts (${maxAttempts}) exhausted for this task.`,
      details: { currentAttempts, maxAttempts, limitType: 'MAX_RECOVERY_ATTEMPTS' },
      requiresHumanReview: true
    };
  }

  const totalDuration = (task?.totalWallClockMs || task?.durationMs || 0);
  const maxDuration = policy.maxTotalTaskDurationMs || 3600000;
  if (totalDuration >= maxDuration) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: `Budget Limit Reached: Maximum cumulative task duration (${Math.round(maxDuration / 1000)}s) exhausted (budget exceeded).`,
      details: { totalDuration, maxDuration, limitType: 'MAX_TOTAL_DURATION' },
      requiresHumanReview: true
    };
  }

  if (milestone && milestone.attemptCount >= 3) {
    return {
      decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
      rationale: `Budget Limit Reached: Maximum attempts (3) for milestone '${milestone.objective}' reached.`,
      details: { milestoneId: milestone.id, attemptCount: milestone.attemptCount, limitType: 'MAX_MILESTONE_ATTEMPTS' },
      requiresHumanReview: true
    };
  }

  // 8. Specific classification-driven recovery decisions

  // Workspace locked / busy -> brief wait/retry
  if (classification === FAILURE_CLASSIFICATIONS.WORKSPACE_LOCKED) {
    return {
      decision: RECOVERY_DECISIONS.WAIT_FOR_PROVIDER,
      rationale: 'Workspace lock is temporarily occupied. Retrying after lock release delay.',
      details: { backoffMs: 2000, classification },
      requiresHumanReview: false
    };
  }

  // Provider rate limited -> backoff & wait
  if (classification === FAILURE_CLASSIFICATIONS.PROVIDER_RATE_LIMITED) {
    return {
      decision: RECOVERY_DECISIONS.WAIT_FOR_PROVIDER,
      rationale: 'Provider API quota or rate limits were reached. Backing off before retrying.',
      details: { backoffMs: 5000, classification },
      requiresHumanReview: false
    };
  }

  // Test environment configuration error (e.g. missing package.json for static project)
  if (classification === FAILURE_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR) {
    return {
      decision: RECOVERY_DECISIONS.REVALIDATE_ONLY,
      rationale: 'Validation failed due to environment or test runner configuration mismatch. Resolving validation policy and revalidating.',
      details: { classification },
      requiresHumanReview: false
    };
  }

  // Code implementation defect -> request targeted revision within revision budget
  if (classification === FAILURE_CLASSIFICATIONS.IMPLEMENTATION_DEFECT) {
    const revisionCount = task?.revisionCount || 0;
    const maxRevisions = policy.maxAllowedRevisions || 2;
    if (revisionCount >= maxRevisions) {
      return {
        decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
        rationale: `Revision budget exhausted: Current revisions (${revisionCount}) reached max allowed revisions (${maxRevisions}).`,
        details: { revisionCount, maxRevisions, limitType: 'MAX_REVISIONS' },
        requiresHumanReview: true
      };
    }

    return {
      decision: RECOVERY_DECISIONS.REQUEST_TARGETED_REVISION,
      rationale: 'Validation tests revealed implementation defects. Requesting targeted revision within revision budget.',
      details: { revisionCount, maxRevisions, classification },
      requiresHumanReview: false
    };
  }

  // Worker timeout, inactivity timeout, hard deadline timeout, or process crash
  if (
    classification === FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT ||
    classification === FAILURE_CLASSIFICATIONS.STARTUP_INACTIVITY_TIMEOUT ||
    classification === FAILURE_CLASSIFICATIONS.HARD_DEADLINE_TIMEOUT ||
    classification === FAILURE_CLASSIFICATIONS.PROCESS_CRASH
  ) {
    // If a valid checkpoint exists with partial work or previous milestone verified output
    if (latestCheckpoint && latestCheckpoint.resumeEligibility === 'RESUME_AVAILABLE') {
      return {
        decision: RECOVERY_DECISIONS.RESUME_FROM_CHECKPOINT,
        rationale: `Worker encountered ${classification}. Resuming execution safely from checkpoint ${latestCheckpoint.id}.`,
        details: { checkpointId: latestCheckpoint.id, classification },
        requiresHumanReview: false
      };
    }

    // Otherwise, retry the same milestone fresh
    return {
      decision: RECOVERY_DECISIONS.RETRY_SAME_MILESTONE,
      rationale: `Worker encountered ${classification}. Retrying milestone execution within authorized recovery budget.`,
      details: { milestoneId: milestone?.id, classification },
      requiresHumanReview: false
    };
  }

  // Default fallback for any unhandled recoverable failure
  return {
    decision: RECOVERY_DECISIONS.REQUEST_HUMAN_APPROVAL,
    rationale: `Unclassified or unhandled failure '${classification}'. Requesting human review.`,
    details: { classification, reason },
    requiresHumanReview: true
  };
}

module.exports = {
  RECOVERY_DECISIONS,
  evaluateRecoveryDecision
};
