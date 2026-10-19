'use strict';

/**
 * Phase 10.12 Milestone Data Model & State Machine
 */

const MILESTONE_STATES = Object.freeze({
  PENDING: 'PENDING',
  READY: 'READY',
  RUNNING: 'RUNNING',
  VERIFYING: 'VERIFYING',
  PASSED: 'PASSED',
  FAILED: 'FAILED',
  BLOCKED: 'BLOCKED',
  SKIPPED: 'SKIPPED'
});

const VALID_TRANSITIONS = Object.freeze({
  [MILESTONE_STATES.PENDING]: [MILESTONE_STATES.READY, MILESTONE_STATES.SKIPPED, MILESTONE_STATES.BLOCKED],
  [MILESTONE_STATES.READY]: [MILESTONE_STATES.RUNNING, MILESTONE_STATES.BLOCKED, MILESTONE_STATES.SKIPPED],
  [MILESTONE_STATES.RUNNING]: [MILESTONE_STATES.VERIFYING, MILESTONE_STATES.FAILED, MILESTONE_STATES.BLOCKED],
  [MILESTONE_STATES.VERIFYING]: [MILESTONE_STATES.PASSED, MILESTONE_STATES.FAILED, MILESTONE_STATES.BLOCKED],
  [MILESTONE_STATES.FAILED]: [MILESTONE_STATES.READY, MILESTONE_STATES.BLOCKED, MILESTONE_STATES.SKIPPED],
  [MILESTONE_STATES.PASSED]: [MILESTONE_STATES.READY], // Permitted for controlled revalidation/re-run
  [MILESTONE_STATES.BLOCKED]: [MILESTONE_STATES.READY, MILESTONE_STATES.FAILED, MILESTONE_STATES.SKIPPED],
  [MILESTONE_STATES.SKIPPED]: [MILESTONE_STATES.READY]
});

/**
 * Validates whether a milestone state transition is permitted.
 */
function canTransitionMilestone(fromState, toState) {
  if (!fromState || !toState) return false;
  if (fromState === toState) return true;
  const allowed = VALID_TRANSITIONS[fromState];
  return Boolean(allowed && allowed.includes(toState));
}

/**
 * Validates milestone definition invariants.
 */
function validateMilestone(m) {
  const errors = [];
  if (!m || typeof m !== 'object') {
    return { valid: false, errors: ['Milestone must be an object'] };
  }

  if (!m.taskId || typeof m.taskId !== 'string') {
    errors.push('taskId is required and must be a string');
  }

  if (!m.objective || typeof m.objective !== 'string' || !m.objective.trim()) {
    errors.push('objective is required and must be a non-empty string');
  }

  if (typeof m.sequenceOrder !== 'number' || m.sequenceOrder < 1) {
    errors.push('sequenceOrder must be a positive integer');
  }

  if (m.dependencies && !Array.isArray(m.dependencies)) {
    errors.push('dependencies must be an array of milestone IDs');
  }

  if (m.requiredDeliverables && !Array.isArray(m.requiredDeliverables)) {
    errors.push('requiredDeliverables must be an array of file paths');
  }

  if (m.allowedFiles && !Array.isArray(m.allowedFiles)) {
    errors.push('allowedFiles must be an array of file paths or globs');
  }

  if (m.acceptanceCriteria && !Array.isArray(m.acceptanceCriteria)) {
    errors.push('acceptanceCriteria must be an array of strings');
  }

  if (m.status && !Object.values(MILESTONE_STATES).includes(m.status)) {
    errors.push(`status must be one of: ${Object.values(MILESTONE_STATES).join(', ')}`);
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Constructs a normalized milestone object.
 */
function createMilestoneDefinition(params) {
  const {
    id = null,
    taskId,
    sequenceOrder = 1,
    dependencies = [],
    objective,
    requiredDeliverables = [],
    allowedFiles = [],
    acceptanceCriteria = [],
    executionBudget = {},
    status = MILESTONE_STATES.PENDING
  } = params;

  const milestone = {
    id: id || `MS-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    taskId,
    sequenceOrder,
    dependencies: Array.isArray(dependencies) ? dependencies : [],
    objective: (objective || '').trim(),
    requiredDeliverables: Array.isArray(requiredDeliverables) ? requiredDeliverables : [],
    allowedFiles: Array.isArray(allowedFiles) ? allowedFiles : [],
    acceptanceCriteria: Array.isArray(acceptanceCriteria) ? acceptanceCriteria : [],
    executionBudget: typeof executionBudget === 'object' && executionBudget !== null ? executionBudget : {},
    attemptCount: 0,
    status,
    checkpointId: null,
    validationEvidence: null,
    failureReason: null,
    startedAt: null,
    completedAt: null
  };

  const validation = validateMilestone(milestone);
  if (!validation.valid) {
    const err = new Error(`Invalid milestone definition: ${validation.errors.join('; ')}`);
    err.code = 'INVALID_MILESTONE_DEFINITION';
    err.details = validation.errors;
    throw err;
  }

  return milestone;
}

module.exports = {
  MILESTONE_STATES,
  VALID_TRANSITIONS,
  canTransitionMilestone,
  validateMilestone,
  createMilestoneDefinition
};
