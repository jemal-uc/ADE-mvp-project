'use strict';

/**
 * Phase 10.12 Autonomous Recovery Policy
 * Defines governance boundaries, execution caps, and security containment rules
 * for autonomous self-recovery operations.
 */

const { FAILURE_CLASSIFICATIONS } = require('./classifier');

// Classifications that are strictly prohibited from autonomous recovery under any circumstances
const STRICTLY_PROHIBITED_AUTO_RECOVERIES = Object.freeze([
  FAILURE_CLASSIFICATIONS.SCOPE_VIOLATION,
  FAILURE_CLASSIFICATIONS.CHECKPOINT_CONFLICT,
  FAILURE_CLASSIFICATIONS.PROVIDER_AUTH_REQUIRED,
  FAILURE_CLASSIFICATIONS.USER_CANCELED
]);

// Classifications that may be auto-recovered if authorized by user policy
const DEFAULT_PERMITTED_CLASSIFICATIONS = Object.freeze([
  FAILURE_CLASSIFICATIONS.WORKER_TIMEOUT,
  FAILURE_CLASSIFICATIONS.STARTUP_INACTIVITY_TIMEOUT,
  FAILURE_CLASSIFICATIONS.HARD_DEADLINE_TIMEOUT,
  FAILURE_CLASSIFICATIONS.PROVIDER_RATE_LIMITED,
  FAILURE_CLASSIFICATIONS.PROCESS_CRASH,
  FAILURE_CLASSIFICATIONS.TEST_ENVIRONMENT_ERROR,
  FAILURE_CLASSIFICATIONS.WORKSPACE_LOCKED
]);

/**
 * Validates a recovery policy object against security constraints and invariant rules.
 */
function validateRecoveryPolicy(policy) {
  const errors = [];
  if (!policy || typeof policy !== 'object') {
    return { valid: false, errors: ['Policy must be an object'] };
  }

  if (!policy.taskId || typeof policy.taskId !== 'string') {
    errors.push('taskId is required and must be a string');
  }

  if (typeof policy.maxRecoveryAttempts !== 'number' || policy.maxRecoveryAttempts < 1 || policy.maxRecoveryAttempts > 10) {
    errors.push('maxRecoveryAttempts must be a number between 1 and 10');
  }

  if (typeof policy.maxTotalTaskDurationMs !== 'number' || policy.maxTotalTaskDurationMs < 60000) {
    errors.push('maxTotalTaskDurationMs must be at least 60000 ms (1 minute)');
  }

  if (typeof policy.maxWorkerDurationPerAttemptMs !== 'number' || policy.maxWorkerDurationPerAttemptMs < 30000) {
    errors.push('maxWorkerDurationPerAttemptMs must be at least 30000 ms (30 seconds)');
  }

  if (typeof policy.maxAllowedRevisions !== 'number' || policy.maxAllowedRevisions < 0 || policy.maxAllowedRevisions > 5) {
    errors.push('maxAllowedRevisions must be a number between 0 and 5');
  }

  // Security containment check: strictly prohibited classifications cannot be permitted
  if (Array.isArray(policy.permittedClassifications)) {
    for (const prohibited of STRICTLY_PROHIBITED_AUTO_RECOVERIES) {
      if (policy.permittedClassifications.includes(prohibited)) {
        errors.push(`Security violation: ${prohibited} can NEVER be permitted for autonomous recovery`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Creates a normalized recovery policy with safe defaults.
 */
function createDefaultRecoveryPolicy(taskId, userAuthorized = false, overrides = {}) {
  const now = new Date().toISOString();

  const policy = {
    id: overrides.id || `POL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    taskId,
    enabled: overrides.enabled !== undefined ? Boolean(overrides.enabled) : true,
    maxRecoveryAttempts: typeof overrides.maxRecoveryAttempts === 'number' ? overrides.maxRecoveryAttempts : 3,
    maxTotalTaskDurationMs: typeof overrides.maxTotalTaskDurationMs === 'number' ? overrides.maxTotalTaskDurationMs : 3600000, // 1 hour
    maxWorkerDurationPerAttemptMs: typeof overrides.maxWorkerDurationPerAttemptMs === 'number' ? overrides.maxWorkerDurationPerAttemptMs : 600000, // 10 minutes
    providerRetryLimits: overrides.providerRetryLimits || { 'Google Antigravity CLI': 2, 'Codex CLI': 2 },
    maxAllowedRevisions: typeof overrides.maxAllowedRevisions === 'number' ? overrides.maxAllowedRevisions : 2,
    permittedClassifications: Array.isArray(overrides.permittedClassifications)
      ? overrides.permittedClassifications.filter(c => !STRICTLY_PROHIBITED_AUTO_RECOVERIES.includes(c))
      : [...DEFAULT_PERMITTED_CLASSIFICATIONS],
    workspaceAuthReference: overrides.workspaceAuthReference || null,
    requireHumanApprovalOnScopeViolation: true, // Non-negotiable security invariant
    requireHumanApprovalOnBudgetExhaustion: true,
    userAuthorized: Boolean(userAuthorized || overrides.userAuthorized),
    approvedAt: (userAuthorized || overrides.userAuthorized) ? (overrides.approvedAt || now) : null,
    approvedBy: overrides.approvedBy || null,
    revokedAt: overrides.revokedAt || null,
    revokedBy: overrides.revokedBy || null,
    expiresAt: overrides.expiresAt || null,
    createdAt: overrides.createdAt || now,
    updatedAt: now
  };

  const validation = validateRecoveryPolicy(policy);
  if (!validation.valid) {
    const err = new Error(`Invalid recovery policy: ${validation.errors.join('; ')}`);
    err.code = 'INVALID_RECOVERY_POLICY';
    err.details = validation.errors;
    throw err;
  }

  return policy;
}

const POLICY_AUTHORIZATION_STATUS = Object.freeze({
  AUTHORIZED: 'AUTHORIZED',
  AUTHORIZATION_REQUIRED: 'AUTHORIZATION_REQUIRED',
  NOT_AUTHORIZED: 'NOT_AUTHORIZED',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED'
});

/**
 * Computes durable authorization status based on policy attributes.
 */
function getPolicyAuthorizationStatus(policy) {
  if (!policy) return POLICY_AUTHORIZATION_STATUS.NOT_AUTHORIZED;
  if (policy.revokedAt) return POLICY_AUTHORIZATION_STATUS.REVOKED;
  if (policy.expiresAt && Date.now() > new Date(policy.expiresAt).getTime()) {
    return POLICY_AUTHORIZATION_STATUS.EXPIRED;
  }
  if (policy.userAuthorized) {
    return POLICY_AUTHORIZATION_STATUS.AUTHORIZED;
  }
  if (policy.enabled === false) {
    return POLICY_AUTHORIZATION_STATUS.NOT_AUTHORIZED;
  }
  return POLICY_AUTHORIZATION_STATUS.AUTHORIZATION_REQUIRED;
}

module.exports = {
  STRICTLY_PROHIBITED_AUTO_RECOVERIES,
  DEFAULT_PERMITTED_CLASSIFICATIONS,
  POLICY_AUTHORIZATION_STATUS,
  validateRecoveryPolicy,
  createDefaultRecoveryPolicy,
  getPolicyAuthorizationStatus
};
